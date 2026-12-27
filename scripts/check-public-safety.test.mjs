import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ENTRIES,
  isolatedEnv,
  tempDir,
  realProgram,
  CHILD_TIMEOUT_OPTION,
  standInText,
  runLeaf,
  runNode,
  stubScannerCache,
} from "./lib/public-safety/test-harness.mjs";

const root = path.resolve(import.meta.dirname, "..");

const EXIT_CLEAN = 0;
const EXIT_BLOCKED = 1;
const EXIT_SCAN_ERROR = 2;
const MODE_EXECUTABLE = 0o755;
const ARG_MAX_FALLBACK = 2_097_152;
const PAIR_BYTES = 380;
const MAX_TREE_FILES = 40_000;
const LONG_NAME_LENGTH = 170;
const EXTRA_PAIRS = 1;
const LIMIT_SCALE = 2;
const FIXTURE_IDENTITY = ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid"];
const REAL_GIT = realProgram("git");
const REAL_GREP = realProgram("grep");

/**
 * Runs the gate in a directory with the given environment, without the named variables.
 * @param {string} cwd
 * @param {Record<string, string | undefined>} env
 * @param {string[]} [unset]
 * @returns {{ status: number | null, text: string }}
 */
function gate(cwd, env, unset = []) {
  const merged = isolatedEnv(env);
  const kept = Object.fromEntries(Object.entries(merged).filter(([name]) => !unset.includes(name)));
  const script = path.join(cwd, "scripts", "check-public-safety.mjs");
  const run = spawnSync(process.execPath, [script], { cwd, encoding: "utf8", env: kept });
  return { status: run.status, text: run.stdout + run.stderr };
}

/**
 * Runs Git in a repository with the fixture identity and the isolated environment, and returns its trimmed output.
 * @param {string} repo
 * @param {string[]} args
 * @returns {string}
 */
function git(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], {
    ...CHILD_TIMEOUT_OPTION,
    encoding: "utf8",
    env: isolatedEnv(),
  }).trim();
}

/**
 * Commits every file of a fixture repository and returns the commit's full ID.
 * @param {string} repo
 * @param {string} message
 * @returns {string}
 */
function commitAll(repo, message) {
  git(repo, ["add", "-A"]);
  git(repo, [...FIXTURE_IDENTITY, "commit", "-q", "-m", message]);
  return git(repo, ["rev-parse", "HEAD"]);
}

/**
 * Copies the gate, its leaf, its library, and its term set into a repository, and commits one document in it.
 * @param {string} repo
 * @param {string} line - the document's one line
 */
function fixture(repo, line) {
  mkdirSync(path.join(repo, "scripts", "public-safety"), { recursive: true });
  copyFileSync(ENTRIES.gate, path.join(repo, "scripts", "check-public-safety.mjs"));
  copyFileSync(ENTRIES.leaf, path.join(repo, "scripts", "outbound-preflight.mjs"));
  cpSync(path.join(root, "scripts", "lib"), path.join(repo, "scripts", "lib"), { recursive: true });
  copyFileSync(
    path.join(root, "scripts", "public-safety", "shape-terms.txt"),
    path.join(repo, "scripts", "public-safety", "shape-terms.txt")
  );
  mkdirSync(path.join(repo, "docs"), { recursive: true });
  writeFileSync(path.join(repo, "docs", "notes.md"), `${line}\n`);
  execFileSync("git", ["init", "-q", repo], { env: isolatedEnv(), ...CHILD_TIMEOUT_OPTION });
  commitAll(repo, "fixture");
}

/**
 * Writes an executable stand-in for Git (or grep) from lines of Bash.
 * @param {string} file
 * @param {string[]} lines
 */
function writeStub(file, lines) {
  writeFileSync(file, standInText(lines));
  chmodSync(file, MODE_EXECUTABLE);
}

/**
 * A Git stand-in that fails the one call whose words contain the match, and passes every other call to the real Git.
 * @param {string} bin
 * @returns {void}
 */
function failingGit(bin) {
  writeStub(path.join(bin, "git"), [
    'case " $* " in',
    '*" $FAIL_MATCH "*)',
    "  echo 'injected producer failure' >&2",
    "  exit 128",
    "  ;;",
    "esac",
    'exec "$REAL_GIT" "$@"',
  ]);
}

/**
 * The environment that puts a stand-in directory first on PATH.
 * @param {string} bin
 * @param {Record<string, string>} extra
 * @returns {Record<string, string>}
 */
function withStubs(bin, extra) {
  return { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`, REAL_GIT, ...extra };
}

/**
 * The gate run for a pushed range: the head and the base it is pushed from.
 * @param {string} repo
 * @param {string} head
 * @param {string} from
 * @returns {{ status: number | null, text: string }}
 */
function pushedRange(repo, head, from) {
  return gate(repo, { PUBLIC_SAFETY_BASE: from, PUBLIC_SAFETY_HEAD: head, RHINO_GATE_SURFACE: "pre-push" });
}

/**
 * The environment of a gate run whose Git stand-in fails the named call.
 * @param {string} bin
 * @param {string} match
 * @param {string} surface
 * @returns {Record<string, string>}
 */
function stubbedEnv(bin, match, surface) {
  return withStubs(bin, { FAIL_MATCH: match, RHINO_GATE_SURFACE: surface });
}

/**
 * The fabricated private host path, assembled at run time from fragments.
 * @returns {string}
 */
function privatePath() {
  return `/${["Users", "fixtureuser"].join("/")}/notes`;
}

await test("the gate refuses an unset, empty, or unknown surface, and a commit-msg with no message", (t) => {
  const repo = path.join(tempDir(t), "repo");
  fixture(repo, "ordinary text");
  const unset = gate(repo, {}, ["RHINO_GATE_SURFACE"]);
  assert.equal(unset.status, EXIT_SCAN_ERROR);
  assert.match(unset.text, /RHINO_GATE_SURFACE/u);
  assert.equal(gate(repo, { RHINO_GATE_SURFACE: "" }).status, EXIT_SCAN_ERROR);
  assert.equal(gate(repo, { RHINO_GATE_SURFACE: "telepathy" }).status, EXIT_SCAN_ERROR);
  assert.equal(gate(repo, { RHINO_GATE_SURFACE: "commit-msg" }, ["PUBLIC_SAFETY_MESSAGE"]).status, EXIT_SCAN_ERROR);
});

await test("the gate refuses outside a repository", (t) => {
  const dir = tempDir(t);
  mkdirSync(path.join(dir, "scripts"));
  copyFileSync(ENTRIES.gate, path.join(dir, "scripts", "check-public-safety.mjs"));
  cpSync(path.join(root, "scripts", "lib"), path.join(dir, "scripts", "lib"), { recursive: true });
  const run = gate(dir, { RHINO_GATE_SURFACE: "main" });
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.text, /not inside a Git repository/u);
});

await test("a credential finding names the input it was found in, exactly as given", (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, "repo");
  mkdirSync(path.join(repo, "docs"), { recursive: true });
  const terms = path.join(dir, "terms.txt");
  writeFileSync(terms, "maintainer-path\tliteral\tzz-synthetic-private-name\n");
  writeFileSync(path.join(repo, "docs", "clean.md"), "ordinary text\n");
  const credential = ["ghp", "_", "8nW3cP6aB4yL9dU2xD7eS0qJ5rG1tM8vK3fZ"].join("");
  writeFileSync(path.join(repo, "docs", "rotation.md"), `rotation notes\n${credential}\n`);
  const tmp = path.join(dir, "tmp");
  mkdirSync(tmp);
  const run = spawnSync(
    process.execPath,
    [ENTRIES.leaf, "--surface", "diff", "--terms", terms, "--file", "docs/clean.md", "--file", "docs/rotation.md"],
    {
      cwd: repo,
      encoding: "utf8",
      ...CHILD_TIMEOUT_OPTION,
      env: isolatedEnv({ TMPDIR: `${tmp}/` }),
    }
  );
  const text = run.stdout + run.stderr;
  assert.equal(run.status, EXIT_BLOCKED);
  assert.match(text, / docs\/rotation\.md:/u);
  assert.ok(!text.includes(" docs/clean.md:"));
  assert.ok(!text.includes("input-"));
  assert.ok(!text.includes(credential));
  assert.ok(!text.includes(dir), "the temporary directory must not be named");
});

await test("a tracked tree of many long names screens in one run, without one argument per path", (t) => {
  const repo = path.join(tempDir(t), "repo");
  fixture(repo, "ordinary text");
  mkdirSync(path.join(repo, "tree"));
  const limit = Number(
    execFileSync("getconf", ["ARG_MAX"], { ...CHILD_TIMEOUT_OPTION, encoding: "utf8" }).trim() || ARG_MAX_FALLBACK
  );
  const count = Math.min(MAX_TREE_FILES, Math.floor((LIMIT_SCALE * limit) / PAIR_BYTES) + EXTRA_PAIRS);
  const name = "n".repeat(LONG_NAME_LENGTH);
  for (let index = 0; index < count; index += 1) {
    writeFileSync(path.join(repo, "tree", `${index}-${name}.md`), `ordinary text ${index}\n`);
  }
  git(repo, ["add", "-A"]);
  const run = gate(repo, { RHINO_GATE_SURFACE: "pre-commit" });
  assert.equal(run.status, EXIT_CLEAN);
  assert.match(run.text, /pre-commit: clean/u);
});

await test("a range screens commit by commit: a path added then deleted inside it is caught, and a merge is screened", (t) => {
  const repo = path.join(tempDir(t), "repo");
  fixture(repo, "ignored");
  const home = privatePath();
  writeFileSync(path.join(repo, "old.md"), `kept from before adoption: ${home}\nsecond line\n`);
  const base = commitAll(repo, "base");
  writeFileSync(path.join(repo, "old.md"), `kept from before adoption: ${home}\nedited second line\n`);
  writeFileSync(path.join(repo, "new.md"), "see ~/notes for details\n");
  const clean = commitAll(repo, "portable change");
  writeFileSync(path.join(repo, "new.md"), `see ~/notes for details\nscratch ${home}\n`);
  commitAll(repo, "add scratch");
  writeFileSync(path.join(repo, "new.md"), "see ~/notes for details\n");
  const leaky = commitAll(repo, "drop scratch");
  assert.equal(pushedRange(repo, clean, base).status, EXIT_CLEAN);
  const blocked = pushedRange(repo, leaky, base);
  assert.equal(blocked.status, EXIT_BLOCKED);
  assert.match(blocked.text, /maintainer-path/u);
  assert.match(blocked.text, /\/new\.md:2/u);
  assert.ok(!blocked.text.includes("fixtureuser"));
  const pr = gate(repo, { PUBLIC_SAFETY_BASE: base, PUBLIC_SAFETY_HEAD: leaky, RHINO_GATE_SURFACE: "pull-request" });
  assert.equal(pr.status, EXIT_BLOCKED);
  git(repo, ["checkout", "-q", "-b", "side", clean]);
  writeFileSync(path.join(repo, "side.md"), "side note\n");
  commitAll(repo, "side note");
  git(repo, ["checkout", "-q", "-"]);
  git(repo, [...FIXTURE_IDENTITY, "merge", "-q", "--no-ff", "-m", "merge side", "side"]);
  assert.equal(pushedRange(repo, git(repo, ["rev-parse", "HEAD"]), leaky).status, EXIT_CLEAN);
});

await test("an empty pre-push range passes; a failing rev-list on a non-empty range is a scan error", (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, "repo");
  fixture(repo, "ordinary text");
  const second = git(repo, ["rev-parse", "HEAD"]);
  const empty = gate(repo, { PUBLIC_SAFETY_BASE: second, PUBLIC_SAFETY_HEAD: second, RHINO_GATE_SURFACE: "pre-push" });
  assert.equal(empty.status, EXIT_CLEAN);
  assert.match(empty.text, /pre-push: clean/u);
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  writeStub(path.join(bin, "git"), [
    'case " $* " in',
    '*" rev-list "*)',
    "  echo 'injected producer failure' >&2",
    "  exit 128",
    "  ;;",
    "esac",
    'exec "$REAL_GIT" "$@"',
  ]);
  const first = git(repo, ["rev-parse", "HEAD"]);
  const refused = gate(
    repo,
    withStubs(bin, { PUBLIC_SAFETY_BASE: first, PUBLIC_SAFETY_HEAD: second, RHINO_GATE_SURFACE: "pre-push" })
  );
  assert.equal(refused.status, EXIT_SCAN_ERROR);
  assert.match(refused.text, /blocked scan-error/u);
});

await test("a producer that fails on the tracked listing, the staged listing, or the head message refuses the scan", (t) => {
  const dir = tempDir(t);
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const repo = path.join(dir, "leaking");
  const leak = privatePath();
  fixture(repo, `notes kept at ${leak}`);
  failingGit(bin);
  assert.equal(gate(repo, stubbedEnv(bin, "unused-word", "pre-commit")).status, EXIT_BLOCKED);
  const listing = gate(repo, stubbedEnv(bin, "ls-files", "pre-commit"));
  assert.equal(listing.status, EXIT_SCAN_ERROR);
  assert.match(listing.text, /blocked scan-error/u);
  const clean = path.join(dir, "clean");
  fixture(clean, "ordinary text");
  assert.equal(gate(clean, stubbedEnv(bin, "unused-word", "pre-commit")).status, EXIT_CLEAN);
  assert.equal(gate(clean, stubbedEnv(bin, "--cached", "pre-commit")).status, EXIT_SCAN_ERROR);
  const message = gate(repo, stubbedEnv(bin, "log", "main"));
  assert.equal(message.status, EXIT_SCAN_ERROR);
  assert.match(message.text, /blocked scan-error/u);
  writeStub(path.join(bin, "grep"), [
    'if [[ " $* " == *" -lF "* || " $* " == *" -lE "* ]]; then',
    "  exit 2",
    "fi",
    'exec "$REAL_GREP" "$@"',
  ]);
  const grepFault = spawnSync(
    process.execPath,
    [ENTRIES.leaf, "--surface", "commit", "--file", path.join(repo, "docs", "notes.md")],
    {
      cwd: repo,
      encoding: "utf8",
      ...CHILD_TIMEOUT_OPTION,
      env: isolatedEnv(withStubs(bin, { REAL_GREP })),
    }
  );
  const text = grepFault.stdout + grepFault.stderr;
  assert.equal(grepFault.status, EXIT_SCAN_ERROR);
  assert.match(text, /blocked scan-error/u);
  assert.ok(!text.includes(leak));
});

await test("a range whose commit list, change list, or tracked listing ends early refuses; the complete history is a finding", (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, "repo");
  fixture(repo, "base");
  const base = git(repo, ["rev-parse", "HEAD"]);
  const home = privatePath();
  writeFileSync(path.join(repo, "leak.md"), `kept\n${home}\n`);
  const leakHead = commitAll(repo, "add leak");
  writeFileSync(path.join(repo, "a.md"), "ordinary\n");
  writeFileSync(path.join(repo, "z.md"), `kept\n${home}\n`);
  const threeHead = commitAll(repo, "add two files");
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const range = { PUBLIC_SAFETY_BASE: base, PUBLIC_SAFETY_HEAD: leakHead, RHINO_GATE_SURFACE: "pre-push" };
  assert.equal(gate(repo, range).status, EXIT_BLOCKED);
  const second = { PUBLIC_SAFETY_BASE: leakHead, PUBLIC_SAFETY_HEAD: threeHead, RHINO_GATE_SURFACE: "pre-push" };
  assert.equal(gate(repo, second).status, EXIT_BLOCKED);
  writeStub(path.join(bin, "git"), [
    'case " $* " in',
    '*" --reverse "*) "$REAL_GIT" "$@" | head -n 1; exit 0 ;;',
    "esac",
    'exec "$REAL_GIT" "$@"',
  ]);
  const twoCommits = { PUBLIC_SAFETY_BASE: base, PUBLIC_SAFETY_HEAD: threeHead, RHINO_GATE_SURFACE: "pre-push" };
  const truncatedCommits = gate(repo, withStubs(bin, twoCommits));
  assert.equal(truncatedCommits.status, EXIT_SCAN_ERROR);
  assert.match(truncatedCommits.text, /blocked scan-error/u);
  writeStub(path.join(bin, "git"), [
    'case " $* " in',
    '*" --name-status "*) "$REAL_GIT" "$@" | head -c 1; exit 0 ;;',
    "esac",
    'exec "$REAL_GIT" "$@"',
  ]);
  const midRecord = gate(repo, withStubs(bin, second));
  assert.equal(midRecord.status, EXIT_SCAN_ERROR);
  assert.match(midRecord.text, /blocked scan-error/u);
  assert.equal(gate(repo, { RHINO_GATE_SURFACE: "main" }).status, EXIT_BLOCKED);
  writeStub(path.join(bin, "git"), ['case " $* " in', '*" ls-files "*) exit 0 ;;', "esac", 'exec "$REAL_GIT" "$@"']);
  assert.equal(gate(repo, withStubs(bin, { RHINO_GATE_SURFACE: "main" })).status, EXIT_CLEAN);
});

await test("a suite started under a hook's Git variables still builds fixtures and leaves the host repository untouched", (t) => {
  const dir = tempDir(t);
  const host = path.join(dir, "host");
  const linked = path.join(dir, "linked");
  mkdirSync(host);
  git(host, ["init", "-q"]);
  git(host, [...FIXTURE_IDENTITY, "commit", "-q", "--allow-empty", "-m", "fixture"]);
  execFileSync("git", ["-C", host, "worktree", "add", "-q", linked], { env: isolatedEnv(), ...CHILD_TIMEOUT_OPTION });
  const gitdir = git(linked, ["rev-parse", "--absolute-git-dir"]);
  const index = path.join(gitdir, "index");
  const probeDir = path.join(dir, "probe");
  mkdirSync(probeDir);
  writeFileSync(
    path.join(probeDir, "probe.test.mjs"),
    [
      'import assert from "node:assert/strict";',
      'import { execFileSync } from "node:child_process";',
      'import { mkdtempSync, rmSync } from "node:fs";',
      'import os from "node:os";',
      'import path from "node:path";',
      'import { test } from "node:test";',
      String.raw`const selectors = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n");`,
      "const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !selectors.includes(name)));",
      'test("a fixture repository is built and committed in isolation", () => {',
      '  const fixture = mkdtempSync(path.join(os.tmpdir(), "hook-fixture-"));',
      "  try {",
      '    execFileSync("git", ["init", "-q", fixture], { env });',
      '    assert.equal(execFileSync("git", ["-C", fixture, "rev-parse", "--show-toplevel"], { encoding: "utf8", env }).trim(), fixture);',
      "  } finally {",
      "    rmSync(fixture, { force: true, recursive: true });",
      "  }",
      "});",
      "",
    ].join("\n")
  );
  const indexBefore = execFileSync("cksum", [index], { ...CHILD_TIMEOUT_OPTION, encoding: "utf8" });
  const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", path.join(probeDir, "probe.test.mjs")], {
    encoding: "utf8",
    ...CHILD_TIMEOUT_OPTION,
    env: Object.fromEntries(
      Object.entries(isolatedEnv({ GIT_DIR: gitdir, GIT_INDEX_FILE: index })).filter(
        ([name]) => name !== "NODE_TEST_CONTEXT"
      )
    ),
  });
  assert.equal(run.status, EXIT_CLEAN, run.stdout + run.stderr);
  assert.match(run.stdout + run.stderr, /# pass 1/u);
  assert.equal(git(host, ["config", "--get", "core.bare"]), "false");
  assert.equal(execFileSync("cksum", [index], { ...CHILD_TIMEOUT_OPTION, encoding: "utf8" }), indexBefore);
});

await test("a tracked listing whose last path lacks its NUL refuses, and a listing that is never read cannot pass", (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, "repo");
  fixture(repo, "ordinary text");
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  writeStub(path.join(bin, "git"), [
    'case " $* " in',
    "*\" ls-files \"*) printf 'docs/notes.md'; exit 0 ;;",
    "esac",
    'exec "$REAL_GIT" "$@"',
  ]);
  const run = gate(repo, withStubs(bin, { RHINO_GATE_SURFACE: "main" }));
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.text, /path listing ends before its last path/u);
});

await test("an unreadable term-screening program is a scan error, never a clean pass", (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, "repo");
  fixture(repo, "ordinary text");
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const terms = path.join(dir, "terms.txt");
  writeFileSync(terms, "maintainer-path\tliteral\tzz-synthetic-private-name\n");
  const planted = path.join(dir, "planted.md");
  writeFileSync(planted, "notes kept at zz-synthetic-private-name\n");
  // Every screening call of the term match reports status 2, which grep uses for a program it cannot read. Status 1
  // means "no match" and cannot be told apart from a clean screen, so only a failure status can refuse here.
  writeStub(path.join(bin, "grep"), [
    'case " $* " in',
    '*" -lF "* | *" -lE "* | *" -nF "* | *" -nE "*) echo \'grep: cannot read the pattern file\' >&2; exit 2 ;;',
    "esac",
    'exec "$REAL_GREP" "$@"',
  ]);
  const run = runLeaf(["--surface", "commit", "--terms", terms, "--file", planted], {
    cwd: repo,
    env: withStubs(bin, { REAL_GREP }),
  });
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.text, /blocked scan-error/u);
  assert.ok(!run.text.includes("zz-synthetic-private-name"));
});

await test("the real gate entry refuses an unset surface and passes a clean message", (t) => {
  const dir = tempDir(t);
  const cache = stubScannerCache(path.join(dir, "cache"));
  const tmp = path.join(dir, "tmp");
  mkdirSync(tmp);
  const env = { PUBLIC_SAFETY_CACHE: cache, TMPDIR: tmp };
  const refused = runNode(ENTRIES.gate, [], { cwd: root, env: { ...env, RHINO_GATE_SURFACE: undefined } });
  assert.equal(refused.status, EXIT_SCAN_ERROR);
  assert.equal(refused.text, "[public-safety] blocked scan-error RHINO_GATE_SURFACE is unset\n");
  const clean = runNode(ENTRIES.gate, [], {
    cwd: root,
    env: { ...env, PUBLIC_SAFETY_MESSAGE: "an ordinary declared message", RHINO_GATE_SURFACE: "commit-msg" },
  });
  assert.equal(clean.status, EXIT_CLEAN, clean.text);
  assert.ok(clean.text.endsWith("[public-safety] commit-msg: clean\n"), clean.text);
});
