import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ENTRIES, isolatedEnv, CHILD_TIMEOUT_OPTION, standInText } from "./lib/public-safety/test-harness.mjs";

const root = path.resolve(import.meta.dirname, "..");

const SCANNER_SOURCE = path.join(root, "scripts", "lib", "public-safety", "scanner.mjs");
const TRUFFLEHOG_VERSION = "3.97.1";
const EXIT_CLEAN = 0;
const EXIT_SCAN_ERROR = 2;
const WAIT_STEP_MS = 100;
const WAIT_STEPS = 600;
const SHA256_HEX_LENGTH = 64;
const ZERO_DIGEST = "0".repeat(SHA256_HEX_LENGTH);
const MODE_EXECUTABLE = 0o755;
const STAGE_PREFIX = ".stage.";
const TERM_LINE = "maintainer-path\tliteral\tzz-synthetic-private-cache\n";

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
 * The approved digest of the host platform, read from the scanner table the leaf loads.
 * @returns {string}
 */
function approvedDigest() {
  const match = new RegExp(`${hostPlatform()}: "([0-9a-f]{64})"`, "u").exec(readFileSync(SCANNER_SOURCE, "utf8"));
  return match?.[1] ?? "";
}

/**
 * Writes an executable file with the given lines.
 * @param {string} file
 * @param {string[]} lines
 */
function writeScript(file, lines) {
  writeFileSync(file, standInText(lines));
  chmodSync(file, MODE_EXECUTABLE);
}

/**
 * The stub scanner: it reports each line with a GitHub-shaped token, and exits 183 when it found one.
 * @returns {string[]}
 */
function stubScannerLines() {
  return [
    "#!/usr/bin/env bash",
    "set -uo pipefail",
    'dir=""',
    'for arg in "$@"; do [[ -d "$arg" ]] && dir="$arg"; done',
    "found=0",
    "while IFS= read -r file; do",
    "  line=$(grep -nE -- 'ghp_[A-Za-z0-9_]{36,255}' \"$file\" 2>/dev/null | head -1 | cut -d: -f1)",
    '  [[ -z "$line" ]] && continue',
    "  found=1",
    "  value=$(grep -oE -- 'ghp_[A-Za-z0-9_]{36,255}' \"$file\" 2>/dev/null | head -1)",
    '  echo \'{"DetectorName":"Github","Raw":"\'"$value"\'","SourceMetadata":{"Data":{"Filesystem":{"file":"\'"$file"\'","line":\'"$line"\'}}}}\'',
    'done < <(find "$dir" -type f 2>/dev/null | sort)',
    '[[ "$found" -eq 1 ]] && exit 183',
    "exit 0",
  ];
}

/**
 * The fake curl: it records the download and writes dummy bytes to its output file.
 * @returns {string[]}
 */
function curlLines() {
  return [
    "#!/usr/bin/env bash",
    ': > "$FAKE_SCENARIO/curl-called"',
    'out=""',
    "while [[ $# -gt 0 ]]; do",
    '  if [[ "$1" == -o ]]; then out="$2"; shift; fi',
    "  shift",
    "done",
    '[[ -n "$out" ]] || exit 2',
    "echo 'not a real archive' > \"$out\"",
  ];
}

/**
 * The fake tar: it answers the one extraction the leaf makes, and hands every other call to the real tar.
 * @returns {string[]}
 */
function tarLines() {
  return [
    "#!/usr/bin/env bash",
    'if [[ "$1" != -xzf || "$3" != -C || "$5" != trufflehog ]]; then exec env PATH="$FAKE_ORIG_PATH" tar "$@"; fi',
    "dest=$4",
    'case "$FAKE_TAR_MODE" in',
    'tar-fail) echo -n partial > "$dest/trufflehog"; exit 1 ;;',
    'dangling) ln -s "$CASE_TMP/absent" "$dest/trufflehog"; exit 0 ;;',
    'noexec) cat "$STUB" > "$dest/trufflehog"; exit 0 ;;',
    "esac",
    'cp "$STUB" "$dest/trufflehog" || exit 1',
    'if [[ "$FAKE_TAR_MODE" == hold ]] && mkdir "$FAKE_SCENARIO/first-extraction" 2>/dev/null; then',
    ': > "$FAKE_SCENARIO/extracted"',
    "  for ((i = 0; i < 600; i++)); do",
    '    [[ -e "$FAKE_SCENARIO/release" ]] && exit 0',
    '    kill -0 "$PPID" 2>/dev/null || exit 1',
    "    sleep 0.1",
    "  done",
    "  exit 1",
    "fi",
    "exit 0",
  ];
}

/**
 * The fake digest tool: the tarball gets the approved digest or an override, a staged scanner can be made to fail, and
 * every other file is digested by the real tool of the same name.
 * @returns {string[]}
 */
function shasumLines() {
  return [
    "#!/usr/bin/env bash",
    'name=$(basename "$0")',
    'last=""',
    "for arg; do last=$arg; done",
    'case "$last" in',
    "*/trufflehog.tar.gz)",
    "  digest=$FAKE_TARBALL_DIGEST",
    '  [[ -n "$digest" ]] || digest=$FAKE_WANT',
    '  echo "$digest  $last"',
    "  exit 0",
    "  ;;",
    "*/trufflehog)",
    '  [[ "$FAKE_DIGEST_FAIL" == 1 ]] && exit 1',
    "  ;;",
    "esac",
    'exec env PATH="$FAKE_ORIG_PATH" "$name" "$@"',
  ];
}

/**
 * The fake mv: with FAKE_MV_RACE set, the first publish loses a race to a complete winning run.
 * @returns {string[]}
 */
function mvLines() {
  return [
    "#!/usr/bin/env bash",
    'case "$*" in',
    "*.stage.*)",
    '  [[ "$FAKE_MV_FAIL" == 1 ]] && exit 1',
    '  if [[ "$FAKE_MV_RACE" == 1 ]] && mkdir "$FAKE_SCENARIO/mv-raced" 2>/dev/null; then',
    '    "$NODE" "$LEAF" --surface commit --terms "$TERMS" --text \'ordinary clean text\' > "$FAKE_SCENARIO/winner-output" 2>&1',
    '    echo -n "$?" > "$FAKE_SCENARIO/winner-exit"',
    "  fi",
    "  ;;",
    "esac",
    'exec env PATH="$FAKE_ORIG_PATH" mv "$@"',
  ];
}

/**
 * The fake chmod: with FAKE_CHMOD set to noop, the mode change does nothing, so an extracted file keeps its mode.
 * @returns {string[]}
 */
function chmodLines() {
  return [
    "#!/usr/bin/env bash",
    'if [[ "$FAKE_CHMOD" == noop ]]; then exit 0; fi',
    'exec env PATH="$FAKE_ORIG_PATH" chmod "$@"',
  ];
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

/**
 * One scenario's directories and the environment every run of it shares.
 * @param {import("node:test").TestContext} t
 * @param {string} name
 * @returns {{ cache: string, env: NodeJS.ProcessEnv, final: string, parent: string, scenario: string, stub: string, terms: string }}
 */
function scenario(t, name) {
  const base = mkdtempSync(path.join(os.tmpdir(), "outbound-preflight-cache-"));
  t.after(() => rmSync(base, { force: true, recursive: true }));
  const scenarioDir = path.join(base, name);
  const bin = path.join(base, "bin");
  const cache = path.join(scenarioDir, "cache");
  const parent = path.join(cache, "trufflehog", TRUFFLEHOG_VERSION);
  const final = path.join(parent, hostPlatform());
  mkdirSync(scenarioDir, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const stub = path.join(base, "stub-scanner");
  writeScript(stub, stubScannerLines());
  const terms = path.join(base, "terms.txt");
  writeFileSync(terms, TERM_LINE);
  writeScript(path.join(bin, "curl"), curlLines());
  writeScript(path.join(bin, "tar"), tarLines());
  writeScript(path.join(bin, "shasum"), shasumLines());
  writeScript(path.join(bin, "mv"), mvLines());
  writeScript(path.join(bin, "chmod"), chmodLines());
  execFileSync("cp", [path.join(bin, "shasum"), path.join(bin, "sha256sum")], { ...CHILD_TIMEOUT_OPTION });
  const env = isolatedEnv({
    CASE_TMP: base,
    FAKE_CHMOD: "real",
    FAKE_DIGEST_FAIL: "0",
    FAKE_MV_FAIL: "0",
    FAKE_MV_RACE: "0",
    FAKE_ORIG_PATH: process.env.PATH ?? "",
    FAKE_SCENARIO: scenarioDir,
    FAKE_WANT: approvedDigest(),
    LEAF: ENTRIES.leaf,
    NODE: process.execPath,
    PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
    PUBLIC_SAFETY_CACHE: cache,
    STUB: stub,
    TERMS: terms,
  });
  return { cache, env, final, parent, scenario: scenarioDir, stub, terms };
}

/**
 * The leaf's argument vector for one run of a scenario.
 * @param {ReturnType<typeof scenario>} s
 * @returns {string[]}
 */
function leafArgs(s) {
  return ["--surface", "commit", "--terms", s.terms, "--text", "ordinary clean text"];
}

/**
 * One run of the leaf against a scenario, with the fake tar mode and any extra environment.
 * @param {ReturnType<typeof scenario>} s
 * @param {string} mode
 * @param {Record<string, string>} [extra]
 * @returns {{ status: number | null, text: string }}
 */
function runOnce(s, mode, extra = {}) {
  const run = spawnSync(process.execPath, [ENTRIES.leaf, ...leafArgs(s)], {
    encoding: "utf8",
    ...CHILD_TIMEOUT_OPTION,
    env: { ...s.env, FAKE_TARBALL_DIGEST: "", FAKE_TAR_MODE: mode, ...extra },
  });
  return { status: run.status, text: run.stdout + run.stderr };
}

/**
 * Starts a run whose first extraction is held until released, and records its output once it has ended.
 * @param {ReturnType<typeof scenario>} s
 * @returns {{ child: import("node:child_process").ChildProcess, exited: Promise<number | null> }}
 */
function startHeldRun(s) {
  const child = spawn(process.execPath, [ENTRIES.leaf, ...leafArgs(s)], {
    env: { ...s.env, FAKE_TARBALL_DIGEST: "", FAKE_TAR_MODE: "hold" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let text = "";
  child.stdout.on("data", (chunk) => {
    text += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    text += String(chunk);
  });
  /** @type {Promise<number | null>} */
  const exited = new Promise((resolve) => {
    child.on("close", (status) => {
      try {
        writeFileSync(path.join(s.scenario, "held-output"), text);
      } catch {
        // The scenario was removed after a failed assertion; nothing is left to record.
      }
      resolve(status);
    });
  });
  return { child, exited };
}

/**
 * Tells whether a cache path holds a scanner without its stamp, the exposure the cache must never show.
 * @param {string} dir
 * @returns {boolean}
 */
function exposed(dir) {
  return existsSync(path.join(dir, "trufflehog")) && !existsSync(path.join(dir, "trufflehog.sha256"));
}

/**
 * The SHA-256 digest of a file, as the leaf records it.
 * @param {string} file
 * @returns {string}
 */
function digestOf(file) {
  return execFileSync("sha256sum", [file], { ...CHILD_TIMEOUT_OPTION, encoding: "utf8" }).split(" ")[0] ?? "";
}

/**
 * Asserts that a published entry holds exactly its scanner and a stamp that is that scanner's digest.
 * @param {string} final
 */
function assertEntry(final) {
  assert.deepEqual(readdirSync(final).toSorted(), ["trufflehog", "trufflehog.sha256"]);
  assert.equal(
    readFileSync(path.join(final, "trufflehog.sha256"), "utf8").trim(),
    digestOf(path.join(final, "trufflehog"))
  );
}

/**
 * Asserts that no staging directory is left in the version directory.
 * @param {string} parent
 */
function assertNoStaging(parent) {
  assert.deepEqual(
    readdirSync(parent).filter((name) => name.startsWith(STAGE_PREFIX)),
    []
  );
}

/**
 * Places a scanner built from the stub at the cache path, executable, and returns its digest.
 * @param {ReturnType<typeof scenario>} s
 * @returns {string}
 */
function placeScanner(s) {
  mkdirSync(s.final, { recursive: true });
  execFileSync("cp", [s.stub, path.join(s.final, "trufflehog")], { ...CHILD_TIMEOUT_OPTION });
  chmodSync(path.join(s.final, "trufflehog"), MODE_EXECUTABLE);
  return digestOf(path.join(s.final, "trufflehog"));
}

await test("a first run downloads once, publishes a stamped entry, and leaves nothing staged", (t) => {
  const s = scenario(t, "first-run");
  assert.equal(runOnce(s, "normal").status, EXIT_CLEAN);
  assert.ok(existsSync(path.join(s.scenario, "curl-called")));
  assertEntry(s.final);
  assertNoStaging(s.parent);
});

await test("an overlapping run completes while the first is paused, and the first then uses the published entry", async (t) => {
  const s = scenario(t, "overlap");
  const held = startHeldRun(s);
  assert.ok(
    await waitUntil(() => existsSync(path.join(s.scenario, "extracted"))),
    "the held run never reached extraction"
  );
  assert.ok(!exposed(s.final), "a scanner is at the cache path without its stamp");
  assert.equal(runOnce(s, "normal").status, EXIT_CLEAN);
  writeFileSync(path.join(s.scenario, "release"), "");
  assert.equal(await held.exited, EXIT_CLEAN);
  assertEntry(s.final);
  assert.deepEqual(readdirSync(s.parent), [hostPlatform()]);
  assertNoStaging(s.parent);
});

await test("a run that loses the rename race keeps the winner's entry exactly as published", (t) => {
  const s = scenario(t, "rename-race");
  assert.equal(runOnce(s, "normal", { FAKE_MV_RACE: "1" }).status, EXIT_CLEAN);
  assert.ok(existsSync(path.join(s.scenario, "mv-raced")), "the race was never injected");
  assert.equal(readFileSync(path.join(s.scenario, "winner-exit"), "utf8"), "0");
  assertEntry(s.final);
  assert.deepEqual(readdirSync(s.parent), [hostPlatform()]);
  assertNoStaging(s.parent);
});

await test("a run killed between extraction and stamping publishes nothing, and a fresh run still bootstraps", async (t) => {
  const s = scenario(t, "killed");
  const held = startHeldRun(s);
  assert.ok(
    await waitUntil(() => existsSync(path.join(s.scenario, "extracted"))),
    "the held run never reached extraction"
  );
  held.child.kill("SIGKILL");
  await held.exited;
  assert.ok(!existsSync(s.final), "a killed run left an entry at the cache path");
  assert.equal(runOnce(s, "normal").status, EXIT_CLEAN);
  assertEntry(s.final);
});

await test("a run terminated while paused refuses, publishes nothing, and leaves no staging directory", async (t) => {
  const s = scenario(t, "terminated");
  const held = startHeldRun(s);
  assert.ok(
    await waitUntil(() => existsSync(path.join(s.scenario, "extracted"))),
    "the held run never reached extraction"
  );
  held.child.kill("SIGTERM");
  writeFileSync(path.join(s.scenario, "release"), "");
  assert.equal(await held.exited, EXIT_SCAN_ERROR);
  assert.match(readFileSync(path.join(s.scenario, "held-output"), "utf8"), /scan-error interrupted/u);
  assert.ok(!existsSync(s.final), "a terminated run published a scanner");
  assertNoStaging(s.parent);
});

await test("a failed extraction, a dangling extraction, or a failed stamp digest refuses with no entry and no staging", (t) => {
  /** @type {[string, string, Record<string, string>, string][]} */
  const cases = [
    ["tar-fail", "tar-fail", {}, "cannot extract the pinned scanner"],
    ["dangling", "dangling", {}, "cannot make the scanner executable"],
    ["stamp-digest-fail", "normal", { FAKE_DIGEST_FAIL: "1" }, "cannot record what was extracted"],
  ];
  for (const [name, mode, extra, message] of cases) {
    const s = scenario(t, name);
    const run = runOnce(s, mode, extra);
    assert.equal(run.status, EXIT_SCAN_ERROR, name);
    assert.ok(run.text.includes(`scan-error ${message}`), name);
    assert.ok(!existsSync(s.final), name);
    assertNoStaging(s.parent);
  }
});

await test("a tarball whose digest does not match the approved digest is refused before extraction", (t) => {
  const s = scenario(t, "digest-mismatch");
  const run = runOnce(s, "normal", { FAKE_TARBALL_DIGEST: ZERO_DIGEST });
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.text, /digest mismatch/u);
  assert.ok(!existsSync(s.final));
  assertNoStaging(s.parent);
});

await test("a scanner with no stamp is refused, not re-downloaded and not stamped", (t) => {
  const s = scenario(t, "unstamped");
  placeScanner(s);
  const run = runOnce(s, "normal");
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.text, /carries no record/u);
  assert.ok(!existsSync(path.join(s.scenario, "curl-called")), "an unstamped scanner sent the run to the network");
  assert.ok(!existsSync(path.join(s.final, "trufflehog.sha256")), "an unstamped scanner was stamped by the run");
});

await test("a stamp that does not match the scanner beside it is refused, and the stamp is left as it was", (t) => {
  const s = scenario(t, "mismatched-stamp");
  placeScanner(s);
  writeFileSync(path.join(s.final, "trufflehog.sha256"), `${ZERO_DIGEST}\n`);
  const run = runOnce(s, "normal");
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.text, /does not match what was extracted/u);
  assert.ok(!existsSync(path.join(s.scenario, "curl-called")), "a mismatched stamp sent the run to the network");
  assert.equal(readFileSync(path.join(s.final, "trufflehog.sha256"), "utf8"), `${ZERO_DIGEST}\n`);
});

await test("a stamped entry whose digest matches is used as it stands, with no download", (t) => {
  const s = scenario(t, "stamped");
  const digest = placeScanner(s);
  writeFileSync(path.join(s.final, "trufflehog.sha256"), `${digest}\n`);
  assert.equal(runOnce(s, "normal").status, EXIT_CLEAN);
  assert.ok(!existsSync(path.join(s.scenario, "curl-called")), "a verified cache entry sent the run to the network");
  assertEntry(s.final);
});

await test("an empty leftover platform directory does not block publication", (t) => {
  const s = scenario(t, "empty-leftover");
  mkdirSync(s.final, { recursive: true });
  assert.equal(runOnce(s, "normal").status, EXIT_CLEAN);
  assertEntry(s.final);
  assertNoStaging(s.parent);
});

const READ_ONLY_DIRECTORY = 0o555;
const WRITABLE_DIRECTORY = 0o755;

await test("a publish whose rename fails refuses, and publishes no scanner entry", (t) => {
  const s = scenario(t, "mv-fail");
  const run = runOnce(s, "normal", { FAKE_MV_FAIL: "1" });
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.ok(run.text.includes("scan-error cannot publish the scanner cache entry"));
  assert.ok(!existsSync(path.join(s.final, "trufflehog")));
  assert.ok(!existsSync(path.join(s.final, "trufflehog.sha256")));
});

await test("a staging directory that cannot be created in the cache refuses before any extraction", (t) => {
  const s = scenario(t, "read-only-cache");
  mkdirSync(s.parent, { recursive: true });
  chmodSync(s.parent, READ_ONLY_DIRECTORY);
  try {
    const run = runOnce(s, "normal");
    assert.equal(run.status, EXIT_SCAN_ERROR);
    assert.ok(run.text.includes("scan-error cannot create a staging directory for the scanner"));
    assert.ok(!existsSync(s.final));
  } finally {
    chmodSync(s.parent, WRITABLE_DIRECTORY);
  }
});

await test("an extracted scanner that is not executable after its mode change refuses, and publishes nothing", (t) => {
  const s = scenario(t, "not-executable");
  const run = runOnce(s, "noexec", { FAKE_CHMOD: "noop" });
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.ok(run.text.includes("scan-error the scanner is not executable after extraction"));
  assert.ok(!existsSync(path.join(s.final, "trufflehog.sha256")));
  assertNoStaging(s.parent);
});
