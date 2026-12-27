// The leaf: screens the given inputs against the term set and the credential scan, and gives one verdict. Exit 0 is
// clean, 1 is blocked, and 2 is a scan error. Nothing it prints holds a matched value.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { credentialScan, runCanary } from "./credential.mjs";
import { parseArguments, stageInputs } from "./inputs.mjs";
import { screenAllTerms } from "./screen.mjs";
import { newScope, run, SCAN_PREFIX, ScanError, scanError, withInterruptWatch } from "./scan.mjs";
import { bootstrapScanner } from "./scanner.mjs";
import { loadTerms } from "./terms.mjs";
import { byteString } from "./text.mjs";

const EXIT_CLEAN = 0;
const EXIT_BLOCKED = 1;
const EXIT_SCAN_ERROR = 2;
const DEFAULT_TEMPORARY_DIRECTORY = "/tmp";
const NEWLINE = "\n";

/**
 * The options one leaf run takes: its scope and the term set the entry falls back on.
 * @typedef {{ defaultTerms: string, scope: import("./scan.mjs").Scope }} Options
 */

/**
 * Creates the run's private working directory under the temporary directory, as the shell does. A directory that cannot
 * be created is undefined, and the run refuses.
 * @param {import("./scan.mjs").Scope} scope
 * @returns {string | undefined}
 */
function makeWork(scope) {
  const base =
    scope.env.TMPDIR === undefined || scope.env.TMPDIR === "" ? DEFAULT_TEMPORARY_DIRECTORY : scope.env.TMPDIR;
  let work;
  try {
    work = mkdtempSync(path.join(base, "public-safety."));
  } catch {
    // Left undefined: the run refuses before it reads anything.
  }
  return work;
}

/**
 * Writes a scan error to standard error: a refusal names what could not be trusted, never a value.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} message
 */
function refuse(scope, message) {
  scope.sinks.err(`${SCAN_PREFIX} blocked scan-error ${message}${NEWLINE}`);
}

/**
 * Counts the newline bytes of a ledger.
 * @param {Buffer} bytes
 * @returns {number}
 */
function countLines(bytes) {
  return byteString(bytes).split(NEWLINE).length - 1;
}

/**
 * Sorts the ledger, counts its findings, and prints the verdict. A ledger that cannot be counted is a scan error, never
 * a zero.
 * @param {import("./scan.mjs").Scope} scope
 * @param {import("./screen.mjs").Ledger} ledger
 * @param {string} surface
 * @returns {Promise<number>}
 */
async function verdict(scope, ledger, surface) {
  const sorted = await run(scope, "sort", ["-u", ledger.path]);
  if (sorted.status === 0) {
    try {
      writeFileSync(ledger.path, sorted.stdout);
    } catch {
      // The unsorted ledger still counts; the verdict does not depend on its order.
    }
  }
  let bytes;
  try {
    bytes = readFileSync(ledger.path);
  } catch {
    return scanError("cannot count the findings ledger");
  }
  const findings = countLines(bytes);
  if (findings > 0) {
    scope.sinks.out(bytes);
    scope.sinks.err(
      `${SCAN_PREFIX} ${surface}: blocked, ${findings} finding(s); publication must not proceed${NEWLINE}`
    );
    return EXIT_BLOCKED;
  }
  scope.sinks.out(Buffer.from(`${SCAN_PREFIX} ${surface}: clean${NEWLINE}`));
  return EXIT_CLEAN;
}

/**
 * Runs the stages of one leaf run in the shell's order. Each stage refuses by throwing a scan error.
 * @param {{ ledger: import("./screen.mjs").Ledger, scope: import("./scan.mjs").Scope, stage: import("./scanner.mjs").Stage, work: string }} context
 * @param {readonly (string | Buffer)[]} argv
 * @param {string} defaultTerms
 * @returns {Promise<number>}
 */
async function execute(context, argv, defaultTerms) {
  const { ledger, scope, work } = context;
  scope.hooks.afterWorkDir?.(work);
  try {
    writeFileSync(ledger.path, "");
  } catch {
    // A ledger that cannot be created fails at its first use, which refuses the scan.
  }
  const parsed = parseArguments(argv, { defaultTerms, scope, work });
  const terms = await loadTerms(scope, parsed.termsFile, work);
  const scanner = await bootstrapScanner(scope, work, context.stage);
  const scan = { inputs: parsed.inputs, ledger, scanner, scope, terms };
  await runCanary(scan, work);
  await screenAllTerms(scan);
  const scanDir = stageInputs({ scope, work }, parsed.inputs);
  await credentialScan(scan, scanDir);
  return verdict(scope, ledger, parsed.surface);
}

/**
 * Runs one leaf screen over argv. The result is the exit status; a refusal is written to the scope's error sink. The
 * working directory is removed however the run ends.
 * @param {readonly (string | Buffer)[]} argv
 * @param {Options} options
 * @returns {Promise<number>}
 */
export async function runPreflight(argv, options) {
  const { defaultTerms, scope } = options;
  const work = makeWork(scope);
  if (work === undefined) {
    refuse(scope, "cannot create a working directory");
    return EXIT_SCAN_ERROR;
  }
  /** @type {import("./scanner.mjs").Stage} */
  const stage = { dir: undefined };
  const ledger = { path: path.join(work, "findings.txt") };
  let status = EXIT_SCAN_ERROR;
  try {
    status = await execute({ ledger, scope, stage, work }, argv, defaultTerms);
  } catch (error) {
    refuse(scope, error instanceof ScanError ? error.message : "the scan failed unexpectedly");
  } finally {
    rmSync(work, { force: true, recursive: true });
    if (stage.dir !== undefined) {
      rmSync(stage.dir, { force: true, recursive: true });
    }
  }
  return status;
}

/**
 * The command-line run: its own scope, its own interrupt watch, and the entry's working directory and environment.
 * @param {{ argv: readonly string[], cwd: string, defaultTerms: string, env: NodeJS.ProcessEnv }} input
 * @returns {Promise<number>}
 */
export async function runPreflightCli(input) {
  const scope = newScope({ cwd: input.cwd, env: input.env });
  return withInterruptWatch(scope, () => runPreflight(input.argv, { defaultTerms: input.defaultTerms, scope }));
}
