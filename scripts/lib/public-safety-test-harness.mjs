// Shared helpers for the public-safety tests: where the entries under test are, how a child process runs under a
// timeout and without the repository-local Git variables, and how a PATH stand-in reaches the real program. Test code
// only: no production module imports this file.
import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..", "..");

/** The timeout every spawned test child gets, so a hung child fails its test instead of stalling the run. */
export const CHILD_TIMEOUT_MS = 120_000;

/** The same timeout as a spawn option, spread into an options object so its keys stay in sorted order. */
export const CHILD_TIMEOUT_OPTION = { timeout: CHILD_TIMEOUT_MS };

/**
 * The entries the tests run. A RED run replaces them from the test side (installRedStub); no production environment
 * variable does.
 */
export const ENTRIES = {
  gate: path.join(root, "scripts", "check-public-safety.mjs"),
  leaf: path.join(root, "scripts", "outbound-preflight.mjs"),
};

/** A stand-in that runs more than this many levels deep refuses, so a stand-in that re-resolves its own name stops. */
export const STAND_IN_DEPTH_LIMIT = 3;
const STAND_IN_DEPTH_VARIABLE = "PUBLIC_SAFETY_STAND_IN_DEPTH";
const SHIM_DIRECTORY_MARKER = "shims";
const SHEBANG = "#!/usr/bin/env bash";

/** The repository-local Git variables, which a hook exports and a test child must never inherit. */
export const LOCAL_GIT_VARIABLES = new Set(
  execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8", timeout: CHILD_TIMEOUT_MS })
    .split("\n")
    .filter((name) => name !== "")
);

/**
 * Tells whether a path is an executable regular file.
 * @param {string} file
 * @returns {boolean}
 */
function isExecutableFile(file) {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The real program of a name on PATH, as an absolute path. Call it before PATH is changed. A version manager's shim
 * re-resolves the name through PATH, which would find a stand-in first, so shim directories are skipped.
 * @param {string} name
 * @returns {string}
 */
export function realProgram(name) {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, name);
    if (!dir.includes(SHIM_DIRECTORY_MARKER) && isExecutableFile(candidate)) {
      return candidate;
    }
  }
  throw new Error(`${name} is not on PATH`);
}

/**
 * The environment of a test child: the repository-local Git variables are removed, and no global or system Git
 * configuration is read. A value of undefined removes its variable.
 * @param {Record<string, string | undefined>} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
export function isolatedEnv(extra = {}) {
  const inherited = Object.entries(process.env).filter(([name]) => !LOCAL_GIT_VARIABLES.has(name));
  /** @type {Record<string, string | undefined>} */
  const merged = {
    ...Object.fromEntries(inherited),
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_SYSTEM: os.devNull,
    ...extra,
  };
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined));
}

/**
 * A fresh directory for one test, removed when the test ends.
 * @param {import("node:test").TestContext} t
 * @returns {string}
 */
export function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "public-safety-test-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

/**
 * Runs a Node entry under the isolated environment and a timeout, and returns its status and both streams merged, as
 * the shell's 2>&1 merged them. A child that fails to start has no status and an empty text, so it cannot pass.
 * @param {string} entry
 * @param {string[]} args
 * @param {{ cwd?: string, env?: Record<string, string | undefined> }} [options]
 * @returns {{ status: number | null, text: string }}
 */
export function runNode(entry, args, options = {}) {
  const run = spawnSync(process.execPath, [entry, ...args], {
    cwd: options.cwd,
    encoding: "utf8",
    env: isolatedEnv(options.env),
    timeout: CHILD_TIMEOUT_MS,
  });
  return { status: run.status, text: run.stdout + run.stderr };
}

/**
 * Runs the leaf (outbound-preflight) under test.
 * @param {string[]} args
 * @param {{ cwd?: string, env?: Record<string, string | undefined> }} [options]
 * @returns {{ status: number | null, text: string }}
 */
export function runLeaf(args, options = {}) {
  return runNode(ENTRIES.leaf, args, options);
}

/**
 * Runs the gate (check-public-safety) that a repository carries in its own scripts directory.
 * @param {string} cwd
 * @param {Record<string, string>} [env]
 * @param {string[]} [unset] - variables removed from the environment for this run
 * @returns {{ status: number | null, text: string }}
 */
export function runGate(cwd, env = {}, unset = []) {
  const removed = Object.fromEntries(unset.map((name) => [name, undefined]));
  const script = path.join(cwd, "scripts", "check-public-safety.mjs");
  return runNode(script, [], { cwd, env: { ...env, ...removed } });
}

/**
 * The text of a stand-in: its body with the depth guard placed after the shebang. A stand-in that runs more than
 * STAND_IN_DEPTH_LIMIT levels deep refuses with status 99.
 * @param {string[]} lines - the stand-in's body; a shebang among them is kept once, first
 * @returns {string}
 */
export function standInText(lines) {
  const body = lines.filter((line) => line !== SHEBANG);
  return [
    SHEBANG,
    `depth=$(( \${${STAND_IN_DEPTH_VARIABLE}:-0} + 1 ))`,
    `(( depth <= ${STAND_IN_DEPTH_LIMIT} )) || exit 99`,
    `export ${STAND_IN_DEPTH_VARIABLE}=$depth`,
    ...body,
    "",
  ].join("\n");
}

/** The RED run's deliberate non-refusing entry: it reports the surface clean and exits 0. */
const STUB_ENTRY_SOURCE = [
  "// The RED run's deliberate non-refusing entry: it reports the surface clean and exits 0.",
  "const flag = process.argv.indexOf('--surface');",
  "const surface = flag === -1 ? 'stub' : process.argv[flag + 1];",
  String.raw`process.stdout.write(surface + ': clean\n');`,
  "process.exitCode = 0;",
  "",
].join("\n");

/**
 * Points every entry under test at a stub that refuses nothing. A RED run calls it from the test side, through
 * `node --import` with a data URL (see the public-safety README); ordinary runs never do. The stub's directory is removed
 * when the process exits.
 * @returns {string} the stub's path
 */
export function installRedStub() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "public-safety-red-stub-"));
  const stub = path.join(dir, "stub-entry.mjs");
  writeFileSync(stub, STUB_ENTRY_SOURCE);
  process.on("exit", () => rmSync(dir, { force: true, recursive: true }));
  ENTRIES.gate = stub;
  ENTRIES.leaf = stub;
  return stub;
}
