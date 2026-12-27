// Shared helpers for the public-safety tests: where the entries under test are, how a child process runs under a
// timeout and without the repository-local Git variables, and how a PATH stand-in reaches the real program. Test code
// only: no production module imports this file.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..", "..", "..");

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

/** The pinned TruffleHog version a scanner cache is keyed by. */
export const TRUFFLEHOG_VERSION = "3.97.1";
const MODE_EXECUTABLE = 0o755;
const SCANNER_NAME = "trufflehog";
const STAMP_NAME = "trufflehog.sha256";

/** The fixed Git identity fixture commits use, so no commit depends on the host's configuration. */
export const FIXTURE_IDENTITY = ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid"];

/**
 * The platform name a scanner is cached under on this host, as the leaf names it.
 * @returns {string}
 */
export function hostPlatform() {
  const system = os.platform() === "darwin" ? "darwin" : "linux";
  const machine = os.arch() === "arm64" ? "arm64" : "amd64";
  return `${system}_${machine}`;
}

/**
 * Quotes a text as one Bash word in single quotes, so no expansion or word splitting reaches it.
 * @param {string} text
 * @returns {string}
 */
export function shellQuote(text) {
  return `'${text.replaceAll("'", String.raw`'\''`)}'`;
}

/**
 * Writes an executable script from Bash lines, with the depth guard a stand-in carries.
 * @param {string} file
 * @param {readonly string[]} lines
 */
export function writeScript(file, lines) {
  writeFileSync(file, standInText([...lines]));
  chmodSync(file, MODE_EXECUTABLE);
}

/**
 * Writes a PATH stand-in: the given Bash lines run first, then the real program by its absolute path, resolved before
 * PATH changes. A line that exits ends the call, which is how a stand-in makes the failure it stands for.
 * @param {string} dir
 * @param {string} name
 * @param {readonly string[]} lines
 * @returns {string} the stand-in's path
 */
export function writeStandIn(dir, name, lines) {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeScript(file, [...lines, `exec ${shellQuote(realProgram(name))} "$@"`]);
  return file;
}

/**
 * A Git stand-in that answers each call whose arguments contain a rule's match with the rule's lines, and passes every
 * other call to the real Git.
 * @param {string} dir
 * @param {readonly { match: string, lines: readonly string[] }[]} rules
 * @returns {string} the directory, for PATH
 */
export function gitStandIn(dir, rules) {
  mkdirSync(dir, { recursive: true });
  const arms = rules.flatMap(({ match, lines }) => [`*${shellQuote(match)}*)`, ...lines, ";;"]);
  writeStandIn(dir, "git", ['case "$*" in', ...arms, "esac"]);
  return dir;
}

/**
 * The PATH a child gets when a stand-in directory is put first on it.
 * @param {string} dir
 * @returns {string}
 */
export function pathWith(dir) {
  return `${dir}${path.delimiter}${process.env.PATH ?? ""}`;
}

/**
 * The stub scanner the cache tests use: it reports each file line that holds a GitHub-shaped token, and exits 183 when
 * it reports one.
 * @returns {string[]}
 */
const STUB_RECORD = `{"DetectorName":"Github","SourceMetadata":{"Data":{"Filesystem":{"file":"%s","line":%s}}}}`;

/**
 * The stub scanner the tests use: it reports each file line that holds a GitHub-shaped token, as one JSON record the
 * leaf reads with jq, and exits 183 when it reports one.
 * @returns {string[]}
 */
export function stubScannerLines() {
  return [
    "set -uo pipefail",
    'dir=""',
    'for arg in "$@"; do [[ -d "$arg" ]] && dir="$arg"; done',
    "found=0",
    "while IFS= read -r file; do",
    "  line=$(grep -nE -- 'ghp_[A-Za-z0-9_]{36,255}' \"$file\" 2>/dev/null | head -1 | cut -d: -f1)",
    '  [[ -z "$line" ]] && continue',
    "  found=1",
    `  printf '${STUB_RECORD}\\n' "$file" "$line"`,
    'done < <(find "$dir" -type f 2>/dev/null | sort)',
    '[[ "$found" -eq 1 ]] && exit 183',
    "exit 0",
  ];
}

/**
 * The SHA-256 digest of a file, as lowercase hexadecimal.
 * @param {string} file
 * @returns {string}
 */
export function fileDigest(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/**
 * Places the stub scanner in a cache root, stamped with its own digest, so the leaf verifies it and uses it without a
 * download.
 * @param {string} cache - the cache root the leaf reads
 * @returns {string} the cache root
 */
export function stubScannerCache(cache) {
  const parent = path.join(cache, "trufflehog", TRUFFLEHOG_VERSION, hostPlatform());
  mkdirSync(parent, { recursive: true });
  const bin = path.join(parent, SCANNER_NAME);
  writeScript(bin, stubScannerLines());
  writeFileSync(path.join(parent, STAMP_NAME), `${fileDigest(bin)}\n`);
  return cache;
}

/**
 * Runs Git in a repository under the isolated environment, with the fixture identity, and returns its trimmed output.
 * @param {string} repo
 * @param {readonly string[]} args
 * @param {Record<string, string | undefined>} [extra]
 * @returns {string}
 */
export function gitIn(repo, args, extra = {}) {
  return execFileSync("git", ["-C", repo, ...FIXTURE_IDENTITY, ...args], {
    ...CHILD_TIMEOUT_OPTION,
    encoding: "utf8",
    env: isolatedEnv(extra),
  }).trim();
}

/**
 * Creates an empty repository at a directory.
 * @param {string} repo
 */
export function initRepo(repo) {
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", repo], { ...CHILD_TIMEOUT_OPTION, env: isolatedEnv() });
}

/**
 * Writes a file of a repository, creating its directories.
 * @param {string} repo
 * @param {string} rel
 * @param {string} content
 */
export function writeRepoFile(repo, rel, content) {
  mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  writeFileSync(path.join(repo, rel), content);
}

/**
 * Writes one file of a repository, stages that file alone, commits it, and returns the full commit ID. Nothing else
 * is staged, so an untracked scripts directory stays untracked.
 * @param {string} repo
 * @param {string} rel
 * @param {string} content
 * @param {string} message
 * @returns {string}
 */
export function commitFile(repo, rel, content, message) {
  writeRepoFile(repo, rel, content);
  gitIn(repo, ["add", "--", rel]);
  gitIn(repo, ["commit", "-q", "-m", message]);
  return gitIn(repo, ["rev-parse", "HEAD"]);
}
