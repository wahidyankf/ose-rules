// The credential scan and its canary. The scanner's raw output is read in memory by jq and never written anywhere; only
// three fields survive, and the canary proves detection and non-disclosure before any real input is read.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { appendFinding, screenPath } from "./screen.mjs";
import { assertCount, eachInTurn, readAll, run, ScanError, scanError } from "./scan.mjs";
import { byteString, readVars, stripNewlines } from "./text.mjs";

const FINDINGS_STATUS = 183;
const CLEAN_STATUS = 0;
const RECORD_FIELDS = 3;
const INPUT_NAME = /^input-(?<index>[0-9]+)$/u;
const JQ_ARGS = [
  "-r",
  "-c",
  'select(type == "object" and has("DetectorName")) | [ .DetectorName, (.SourceMetadata.Data.Filesystem.file // "<unknown>"), (.SourceMetadata.Data.Filesystem.line // 0) ] | @tsv',
];
const CANARY_FRAGMENTS = ["7mQ2vN9rA", "5xK8bT3wC", "6dR1zH4pF", "0sJ7uL2eV"];
const SCANNER_FLAGS = ["--json", "--no-verification", "--no-update", "--fail", "--fail-on-scan-errors"];

/**
 * What a credential scan needs: the scope, the scanner, the term set, the inputs in staging order, and the ledger.
 * @typedef {{
 *   inputs: readonly import("./screen.mjs").Input[],
 *   ledger: import("./screen.mjs").Ledger,
 *   scanner: string,
 *   scope: import("./scan.mjs").Scope,
 *   terms: readonly import("./terms.mjs").Term[],
 * }} ScanContext
 */

/**
 * The label a scanner-reported file carries. A staged copy named input-N takes the label of input N; any other name
 * stands for itself.
 * @param {string} reported - the byte string the scanner reported
 * @param {readonly import("./screen.mjs").Input[]} inputs
 * @returns {string}
 */
export function inputLabel(reported, inputs) {
  const name = reported.slice(reported.lastIndexOf("/") + 1);
  const match = INPUT_NAME.exec(name);
  const input = match?.groups?.index === undefined ? undefined : inputs[Number(match.groups.index)];
  return input === undefined ? name : input.label;
}

/**
 * Scans a directory with TruffleHog and records one finding for each credential it reports. The scanner's status and
 * jq's decide together: a clean run and a finding run are the only statuses a scan accepts.
 * @param {ScanContext} context
 * @param {string} dir
 */
export async function credentialScan(context, dir) {
  const { scope, scanner, terms, inputs, ledger } = context;
  const scanned = await run(scope, scanner, ["filesystem", dir, ...SCANNER_FLAGS]);
  const parsed = await run(scope, "jq", JQ_ARGS, { input: scanned.stdout });
  if (parsed.stderr.length > 0) {
    scanError("scanner output did not match the expected record shape");
  }
  const status = parsed.status === CLEAN_STATUS ? scanned.status : parsed.status;
  if (status !== CLEAN_STATUS && status !== FINDINGS_STATUS) {
    scanError("the credential scan did not complete");
  }
  const lines = stripNewlines(byteString(parsed.stdout)).split("\n");
  let seen = 0;
  await eachInTurn(readAll(scope, "scannerRecords", lines), async (line) => {
    seen += 1;
    const [detector = "", reported = "", count = ""] = readVars(line, RECORD_FIELDS);
    if (detector === "") {
      return;
    }
    const shown = await screenPath(scope, terms, inputLabel(reported, inputs));
    appendFinding(ledger, detector, shown, count === "" ? "0" : count);
  });
  assertCount(seen, lines.length, "the scanner records end before the last one");
}

/**
 * Creates the canary's directory and writes the inert canary into it.
 * @param {string} work - the scan's private working directory
 * @returns {{ dir: string, value: string, payload: string }}
 */
function writeCanary(work) {
  let dir;
  try {
    dir = mkdtempSync(path.join(work, "canary."));
  } catch {
    return scanError("cannot create the canary directory");
  }
  const payload = CANARY_FRAGMENTS.join("");
  const value = `ghp_${payload}`;
  try {
    writeFileSync(path.join(dir, "canary.txt"), `${value}\n`);
  } catch {
    return scanError("cannot write the inert canary");
  }
  return { dir, payload, value };
}

/**
 * Proves the scanner detects a fabricated, unissued credential shape and never discloses it. The canary keeps its own
 * ledger so a proof never becomes a real finding. Each failure refuses the scan before any real input is read.
 * @param {ScanContext} context
 * @param {string} work - the scan's private working directory
 */
export async function runCanary(context, work) {
  const { dir, payload, value } = writeCanary(work);
  const ledger = { path: path.join(work, "canary-findings.txt") };
  writeFileSync(ledger.path, "");
  let failed = false;
  try {
    await credentialScan({ ...context, ledger }, dir);
  } catch (error) {
    rmSync(dir, { force: true, recursive: true });
    if (!(error instanceof ScanError)) {
      throw error;
    }
    failed = true;
  }
  const captured = byteString(readFileSync(ledger.path));
  const detected = captured.split("\n").length - 1;
  rmSync(dir, { force: true, recursive: true });
  if (failed) {
    scanError("the canary scan could not complete: the scanner cannot be trusted");
  }
  if (captured.includes(value) || captured.includes(payload)) {
    scanError("the canary value reached the output: the sanitizer cannot be trusted");
  }
  if (detected < 1) {
    scanError("the canary produced no detection: the scanner cannot be trusted");
  }
}
