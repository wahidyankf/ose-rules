import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const LEAF = path.join(root, "scripts", "outbound-preflight.mjs");
const TRUFFLEHOG_VERSION = "3.97.1";
const EXIT_CLEAN = 0;
const EXIT_BLOCKED = 1;
const EXIT_SCAN_ERROR = 2;
const WAIT_STEP_MS = 50;
const WAIT_STEPS = 600;
const MODE_EXECUTABLE = 0o755;
const SCANNER_STATUS_TERMINATED = 143;
/**
 * Tells whether a path is an executable file.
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
 * The real program of a name on PATH. A version manager's shim re-resolves the name through PATH, which would find a
 * stand-in first, so shim directories are skipped.
 * @param {string} name
 * @returns {string}
 */
function realProgram(name) {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, name);
    if (!dir.includes("shims") && isExecutableFile(candidate)) {
      return candidate;
    }
  }
  throw new Error(`${name} is not on PATH`);
}

const REAL_JQ = realProgram("jq");
const LEAF_TIMEOUT_MS = 120_000;
const LOCAL_GIT_VARIABLES = new Set(
  execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" })
    .split("\n")
    .filter((name) => name !== "")
);

/**
 * The environment of a test child with the repository-local Git variables removed.
 * @param {Record<string, string>} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
function isolatedEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !LOCAL_GIT_VARIABLES.has(name)));
  return { ...env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: os.devNull, ...extra };
}

/**
 * A fresh directory for one test, removed when the test ends.
 * @param {import("node:test").TestContext} t
 * @returns {string}
 */
function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "outbound-preflight-faults-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

/**
 * The platform name the pinned scanner is cached under on this host.
 * @returns {string}
 */
function hostPlatform() {
  const system = os.platform() === "darwin" ? "darwin" : "linux";
  const machine = os.arch() === "arm64" ? "arm64" : "amd64";
  return `${system}_${machine}`;
}

/**
 * Writes an executable file with the given lines.
 * @param {string} file
 * @param {string[]} lines
 */
function writeScript(file, lines) {
  writeFileSync(file, `${lines.join("\n")}\n`);
  chmodSync(file, MODE_EXECUTABLE);
}

/**
 * The fault scanner: each canary mode either fails, reports a finding, or holds until it is signalled.
 * @returns {string[]}
 */
function faultScannerLines() {
  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'case "$CANARY_FAULT" in',
    "missing) exit 0 ;;",
    "missing-183) exit 183 ;;",
    "scanner-error) exit 42 ;;",
    "malformed) echo '{broken'; exit 183 ;;",
    "*)",
    '    file=$(find "$2" -type f -name canary.txt -print -quit)',
    '    [[ -n "$file" ]] || exit 44',
    '    if [[ "$CANARY_FAULT" == signal ]]; then',
    '        [[ -s "$file" ]] || exit 45',
    '        echo "$$" >"$SCANNER_ACK"',
    "        sleep 1",
    "        exit 143",
    "    fi",
    '    value=$(<"$file")',
    '    echo "$value" >"$FAULT_MARKER"',
    '    echo \'{"DetectorName":"Github","Raw":"\'"$value"\'","SourceMetadata":{"Data":{"Filesystem":{"file":"canary.txt","line":1}}}}\'',
    "    exit 183",
    "    ;;",
    "esac",
  ];
}

/**
 * The jq stand-in: a fault mode fails it, passes its input through, leaks the payload, or runs the real jq.
 * @returns {string[]}
 */
function jqStandInLines() {
  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'case "$CANARY_FAULT" in',
    "jq-error) exit 43 ;;",
    "passthrough) cat ;;",
    "payload-leak)",
    '    "$REAL_JQ" -r \'.Raw | sub("^[^_]*_"; "")\'',
    "    ;;",
    '*) exec "$REAL_JQ" "$@" ;;',
    "esac",
  ];
}

/**
 * The digest of a file, as the leaf computes it.
 * @param {string} file
 * @returns {string}
 */
function digestFile(file) {
  return execFileSync("sha256sum", [file], { encoding: "utf8" }).split(" ")[0] ?? "";
}

/**
 * Runs the leaf synchronously with the given environment.
 * @param {string[]} args
 * @param {Record<string, string>} env
 * @returns {{ status: number | null, text: string }}
 */
function leafSync(args, env) {
  const run = spawnSync(process.execPath, [LEAF, ...args], {
    encoding: "utf8",
    env: isolatedEnv(env),
    timeout: LEAF_TIMEOUT_MS,
  });
  return { status: run.status, text: run.stdout + run.stderr };
}

/**
 * Places the fault scanner in a cache, stamped with its own digest, and returns the cache directory.
 * @param {string} dir
 * @returns {string}
 */
function faultCache(dir) {
  const cache = path.join(dir, "fault-cache");
  const scanner = path.join(cache, "trufflehog", TRUFFLEHOG_VERSION, hostPlatform(), "trufflehog");
  mkdirSync(path.dirname(scanner), { recursive: true });
  writeScript(scanner, faultScannerLines());
  writeFileSync(`${scanner}.sha256`, `${digestFile(scanner)}\n`);
  return cache;
}

/**
 * Waits, bounded, until a predicate holds.
 * @param {() => boolean} predicate
 * @param {number} [step]
 * @returns {Promise<boolean>}
 */
async function waitUntil(predicate, step = 0) {
  if (predicate()) {
    return true;
  }
  if (step >= WAIT_STEPS) {
    return false;
  }
  await new Promise((resolve) => {
    setTimeout(resolve, WAIT_STEP_MS);
  });
  return waitUntil(predicate, step + 1);
}

await test("the scanner refuses before key generation, and real detection proves the canary", (t) => {
  const dir = tempDir(t);
  const bin = path.join(dir, "bin");
  const scoped = path.join(dir, "preflight-tmp");
  mkdirSync(bin);
  mkdirSync(scoped);
  const terms = path.join(dir, "terms.txt");
  writeFileSync(terms, "maintainer-path\tliteral\tzz-synthetic-private-canary\n");
  const credential = path.join(dir, "inert.txt");
  const inert = ["ghp", "_", "8nW3cP6aB4yL9dU2xD7eS0qJ5rG1tM8vK3fZ"].join("");
  writeFileSync(credential, `${inert}\n`);
  const attempts = path.join(dir, "openssl-attempts");
  writeFileSync(attempts, "");
  writeScript(path.join(bin, "openssl"), [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'echo attempt >>"$OPENSSL_ATTEMPTS"',
    "exit 99",
  ]);
  const env = { OPENSSL_ATTEMPTS: attempts, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`, TMPDIR: scoped };
  assert.equal(
    leafSync(["--surface", "commit", "--terms", terms, "--text", "ordinary clean text"], env).status,
    EXIT_CLEAN
  );
  assert.equal(readFileSync(attempts, "utf8"), "");
  const found = leafSync(["--surface", "logs", "--terms", terms, "--file", credential], env);
  assert.equal(found.status, EXIT_BLOCKED);
  assert.ok(!found.text.includes(inert));
  assert.deepEqual(readdirSync(scoped), []);
  assert.equal(readFileSync(attempts, "utf8"), "");
});

await test("each canary fault refuses with a scan error, discloses nothing, and leaves no workspace", (t) => {
  const dir = tempDir(t);
  const bin = path.join(dir, "bin");
  const scoped = path.join(dir, "preflight-tmp");
  mkdirSync(bin);
  mkdirSync(scoped);
  const terms = path.join(dir, "terms.txt");
  writeFileSync(terms, "maintainer-path\tliteral\tzz-synthetic-private-canary\n");
  writeScript(path.join(bin, "jq"), jqStandInLines());
  const credential = ["ghp", "_", "8nW3cP6aB4yL9dU2xD7eS0qJ5rG1tM8vK3fZ"].join("");
  const cache = faultCache(dir);
  for (const mode of [
    "missing",
    "missing-183",
    "scanner-error",
    "malformed",
    "jq-error",
    "passthrough",
    "payload-leak",
  ]) {
    const env = {
      CANARY_FAULT: mode,
      FAULT_MARKER: path.join(dir, "fault-marker"),
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
      PUBLIC_SAFETY_CACHE: cache,
      REAL_JQ,
      SCANNER_ACK: path.join(dir, "scanner-ack"),
      TMPDIR: scoped,
    };
    const run = leafSync(["--surface", "commit", "--terms", terms, "--text", "ordinary clean text"], env);
    assert.equal(run.status, EXIT_SCAN_ERROR, mode);
    assert.match(run.text, /scan-error/u, mode);
    assert.ok(!run.text.includes(credential), mode);
    assert.deepEqual(readdirSync(scoped), [], mode);
  }
});

await test("a signal to the leaf retires it and its scanner, and leaves no workspace", async (t) => {
  const dir = tempDir(t);
  const bin = path.join(dir, "bin");
  const scoped = path.join(dir, "preflight-tmp");
  mkdirSync(bin);
  mkdirSync(scoped);
  const terms = path.join(dir, "terms.txt");
  writeFileSync(terms, "maintainer-path\tliteral\tzz-synthetic-private-canary\n");
  writeScript(path.join(bin, "jq"), jqStandInLines());
  const ack = path.join(dir, "scanner-ack");
  const child = spawn(
    process.execPath,
    [LEAF, "--surface", "commit", "--terms", terms, "--text", "ordinary clean text"],
    {
      env: isolatedEnv({
        CANARY_FAULT: "signal",
        PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
        PUBLIC_SAFETY_CACHE: faultCache(dir),
        REAL_JQ,
        SCANNER_ACK: ack,
        TMPDIR: scoped,
      }),
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    output += String(chunk);
  });
  /** @type {Promise<number | null>} */
  const exited = new Promise((resolve) => {
    child.on("close", (status) => {
      resolve(status);
    });
  });
  assert.ok(await waitUntil(() => existsSync(ack)), "the scanner never acknowledged the fixture");
  const scannerPid = Number(readFileSync(ack, "utf8").trim());
  child.kill("SIGTERM");
  const status = await exited;
  assert.notEqual(status, EXIT_CLEAN);
  assert.notEqual(status, SCANNER_STATUS_TERMINATED);
  assert.ok(!output.includes("ghp_"));
  assert.deepEqual(readdirSync(scoped), []);
  let scannerAlive = true;
  try {
    process.kill(scannerPid, 0);
  } catch {
    scannerAlive = false;
  }
  assert.equal(scannerAlive, false, "the interrupted scanner survived");
});
