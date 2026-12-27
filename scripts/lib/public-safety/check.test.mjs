// The gate's own steps, run in process against fixture repositories: each surface, each refusal before and after the
// leaf, and each Git producer it reads. These runs are attributed to the real check.mjs.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { runCheck } from "./check.mjs";
import {
  commitFile,
  gitIn,
  gitStandIn,
  initRepo,
  isolatedEnv,
  pathWith,
  stubScannerCache,
  tempDir,
  writeRepoFile,
} from "./test-harness.mjs";

const EXIT_CLEAN = 0;
const EXIT_BLOCKED = 1;
const EXIT_SCAN_ERROR = 2;
const PREFIX = "[public-safety]";
const TERM = "zz-gate-private-term";
const TERM_LINE = `maintainer-path\tliteral\t${TERM}\n`;
const LEAF_NAME = "outbound-preflight.mjs";
const UNSET_NAME = "RHINO_GATE_SURFACE";
const SHORT_PREFIX_LENGTH = 8;
const MISSING_COMMIT = "abcdef1";

/**
 * Writes the files the gate reads from a scripts directory.
 * @param {string} here
 * @param {string} terms
 */
function writeScriptsDir(here, terms) {
  mkdirSync(path.join(here, "public-safety"), { recursive: true });
  writeFileSync(path.join(here, LEAF_NAME), "");
  writeFileSync(path.join(here, "public-safety", "shape-terms.txt"), terms);
}

/**
 * A repository and the scripts directory the gate reads from it: a leaf placeholder, a term set, and a stub scanner
 * cache. The scripts directory is never staged, so the tracked tree holds only what a test commits.
 * @param {import("node:test").TestContext} t
 * @param {string} [terms]
 * @returns {{ base: string, cache: string, here: string, repo: string, tmp: string }}
 */
function gateFixture(t, terms = TERM_LINE) {
  const base = tempDir(t);
  const repo = path.join(base, "repo");
  initRepo(repo);
  const here = path.join(repo, "scripts");
  writeScriptsDir(here, terms);
  const tmp = path.join(base, "tmp");
  mkdirSync(tmp);
  return { base, cache: stubScannerCache(path.join(base, "cache")), here, repo, tmp };
}

/**
 * The environment one gate run gets. Every gate variable is unset unless the run names it.
 * @param {ReturnType<typeof gateFixture>} fx
 * @param {Record<string, string | undefined>} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
function gateEnv(fx, extra = {}) {
  return isolatedEnv({
    PUBLIC_SAFETY_BASE: undefined,
    PUBLIC_SAFETY_CACHE: fx.cache,
    PUBLIC_SAFETY_HEAD: undefined,
    PUBLIC_SAFETY_MESSAGE: undefined,
    RHINO_GATE_SURFACE: undefined,
    TMPDIR: fx.tmp,
    ...extra,
  });
}

/**
 * Runs the gate in process and captures what it writes to standard output and standard error.
 * @param {import("node:test").TestContext} t
 * @param {string} here
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<{ err: string, out: string, status: number }>}
 */
async function gateRun(t, here, env) {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  /** @type {import("./scan.mjs").Sinks} */
  const sinks = {
    err: (text) => {
      err.push(text);
    },
    out: (bytes) => {
      out.push(bytes.toString("latin1"));
    },
  };
  const status = await runCheck({ env, here, sinks });
  return { err: err.join(""), out: out.join(""), status };
}

/**
 * Two commits on the current branch, the first clean and the second adding one more clean file.
 * @param {string} repo
 * @returns {{ first: string, second: string }}
 */
function twoCommits(repo) {
  const first = commitFile(repo, "docs/base.md", "ordinary text\n", "base");
  const second = commitFile(repo, "docs/next.md", "more ordinary text\n", "next");
  return { first, second };
}

await test("the gate refuses an unset, empty, or unknown surface before it screens anything", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  const unset = await gateRun(t, fx.here, gateEnv(fx));
  assert.equal(unset.status, EXIT_SCAN_ERROR);
  assert.equal(unset.err, `${PREFIX} blocked scan-error ${UNSET_NAME} is unset\n`);
  assert.equal(unset.out, "");
  const empty = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "" }));
  assert.equal(empty.err, `${PREFIX} blocked scan-error ${UNSET_NAME} is unset\n`);
  const unknown = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "bogus" }));
  assert.equal(unknown.status, EXIT_SCAN_ERROR);
  assert.equal(unknown.err, `${PREFIX} blocked scan-error ${UNSET_NAME} is not a known surface\n`);
});

await test("the gate refuses when its scripts directory is not inside any Git repository", async (t) => {
  const fx = gateFixture(t);
  const loose = path.join(fx.base, "loose", "scripts");
  writeScriptsDir(loose, TERM_LINE);
  const run = await gateRun(
    t,
    loose,
    gateEnv(fx, { PUBLIC_SAFETY_MESSAGE: "ordinary", RHINO_GATE_SURFACE: "commit-msg" })
  );
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.equal(run.err, `${PREFIX} blocked scan-error not inside a Git repository\n`);
});

await test("the gate refuses when the leaf wrapper beside it is missing", async (t) => {
  const fx = gateFixture(t);
  rmSync(path.join(fx.here, LEAF_NAME));
  const run = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PUBLIC_SAFETY_MESSAGE: "ordinary", RHINO_GATE_SURFACE: "commit-msg" })
  );
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.equal(run.err, `${PREFIX} blocked scan-error the leaf wrapper is missing or not executable\n`);
});

await test("commit-msg passes a clean declared message and blocks a message that holds the term", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  const clean = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PUBLIC_SAFETY_MESSAGE: "an ordinary declared message", RHINO_GATE_SURFACE: "commit-msg" })
  );
  assert.equal(clean.status, EXIT_CLEAN);
  assert.ok(clean.out.endsWith(`${PREFIX} commit-msg: clean\n`));
  const held = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PUBLIC_SAFETY_MESSAGE: `notes about ${TERM}`, RHINO_GATE_SURFACE: "commit-msg" })
  );
  assert.equal(held.status, EXIT_BLOCKED);
  assert.match(held.err, /commit: blocked, 1 finding\(s\)/u);
});

await test("commit-msg refuses a run with no declared message, and one whose ref name cannot be read", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  const none = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "commit-msg" }));
  assert.equal(none.status, EXIT_SCAN_ERROR);
  assert.equal(none.err, `${PREFIX} blocked scan-error commit-msg received no declared message\n`);
  const bin = gitStandIn(path.join(fx.base, "bin"), [
    { lines: ["exit 128"], match: "symbolic-ref" },
    { lines: ["exit 128"], match: "rev-parse --short" },
  ]);
  const noRef = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PATH: pathWith(bin), PUBLIC_SAFETY_MESSAGE: "ordinary", RHINO_GATE_SURFACE: "commit-msg" })
  );
  assert.equal(noRef.status, EXIT_SCAN_ERROR);
  assert.equal(noRef.err, `${PREFIX} blocked scan-error cannot read the ref name\n`);
});

await test("commit-msg names a detached HEAD by its short commit ID and passes a clean message on it", async (t) => {
  const fx = gateFixture(t);
  const head = commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  gitIn(fx.repo, ["checkout", "-q", "--detach", head]);
  const run = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PUBLIC_SAFETY_MESSAGE: "an ordinary declared message", RHINO_GATE_SURFACE: "commit-msg" })
  );
  assert.equal(run.status, EXIT_CLEAN);
  assert.ok(run.out.endsWith(`${PREFIX} commit-msg: clean\n`));
});

await test("pre-commit passes clean files, and blocks a tracked or staged path or content", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  writeRepoFile(fx.repo, "docs/new.md", "ordinary staged text\n");
  gitIn(fx.repo, ["add", "--", "docs/new.md"]);
  const clean = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "pre-commit" }));
  assert.equal(clean.status, EXIT_CLEAN);
  assert.ok(clean.out.endsWith(`${PREFIX} pre-commit: clean\n`));

  commitFile(fx.repo, "docs/held.md", `held ${TERM}\n`, "held");
  const tracked = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "pre-commit" }));
  assert.equal(tracked.status, EXIT_BLOCKED);
  assert.match(tracked.err, /baseline: blocked/u);

  gitIn(fx.repo, ["rm", "-q", "--cached", "docs/held.md"]);
  writeRepoFile(fx.repo, `docs/${TERM}.md`, "ordinary staged text\n");
  gitIn(fx.repo, ["add", "--", `docs/${TERM}.md`]);
  const staged = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "pre-commit" }));
  assert.equal(staged.status, EXIT_BLOCKED);
  assert.match(staged.err, /baseline: blocked/u);
});

await test("pre-commit passes an empty repository, which has nothing to screen", async (t) => {
  const fx = gateFixture(t);
  const run = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "pre-commit" }));
  assert.equal(run.status, EXIT_CLEAN);
  assert.equal(run.out, `${PREFIX} pre-commit: clean\n`);
});

await test("pre-commit refuses a path listing that fails, and one whose last path lacks its terminator", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  const failing = gitStandIn(path.join(fx.base, "fail"), [{ lines: ["exit 128"], match: "ls-files" }]);
  const failed = await gateRun(t, fx.here, gateEnv(fx, { PATH: pathWith(failing), RHINO_GATE_SURFACE: "pre-commit" }));
  assert.equal(failed.status, EXIT_SCAN_ERROR);
  assert.equal(failed.err, `${PREFIX} blocked scan-error cannot list the paths to scan\n`);
  const partial = gitStandIn(path.join(fx.base, "partial"), [
    { lines: ["printf 'docs/notes.md'", "exit 0"], match: "ls-files" },
  ]);
  const cut = await gateRun(t, fx.here, gateEnv(fx, { PATH: pathWith(partial), RHINO_GATE_SURFACE: "pre-commit" }));
  assert.equal(cut.status, EXIT_SCAN_ERROR);
  assert.equal(cut.err, `${PREFIX} blocked scan-error the path listing ends before its last path\n`);
});

await test("a missing tracked file or a dangling symlink is named, never read as content", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/gone.md", `held ${TERM}\n`, "gone");
  rmSync(path.join(fx.repo, "docs", "gone.md"));
  symlinkSync("missing-target.md", path.join(fx.repo, "docs", "dangling.md"));
  gitIn(fx.repo, ["add", "--", "docs/dangling.md"]);
  gitIn(fx.repo, ["commit", "-q", "-m", "dangling"]);
  const run = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "pre-commit" }));
  assert.equal(run.status, EXIT_CLEAN);
  assert.ok(run.out.endsWith(`${PREFIX} pre-commit: clean\n`));
});

/**
 * The environment of a pre-push run over a declared range.
 * @param {ReturnType<typeof gateFixture>} fx
 * @param {string} base
 * @param {string} head
 * @param {Record<string, string | undefined>} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
function pushEnv(fx, base, head, extra = {}) {
  return gateEnv(fx, { PUBLIC_SAFETY_BASE: base, PUBLIC_SAFETY_HEAD: head, RHINO_GATE_SURFACE: "pre-push", ...extra });
}

await test("pull-request screens a declared message, and refuses a range with only one end declared", async (t) => {
  const fx = gateFixture(t);
  const { first } = twoCommits(fx.repo);
  const message = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PUBLIC_SAFETY_MESSAGE: "an ordinary declared message", RHINO_GATE_SURFACE: "pull-request" })
  );
  assert.equal(message.status, EXIT_CLEAN);
  assert.ok(message.out.endsWith(`${PREFIX} pull-request: clean\n`));
  const onlyBase = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PUBLIC_SAFETY_BASE: first, RHINO_GATE_SURFACE: "pull-request" })
  );
  assert.equal(onlyBase.status, EXIT_SCAN_ERROR);
  assert.equal(onlyBase.err, `${PREFIX} blocked scan-error pull-request range is incomplete\n`);
  const onlyHead = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PUBLIC_SAFETY_HEAD: first, RHINO_GATE_SURFACE: "pull-request" })
  );
  assert.equal(onlyHead.err, `${PREFIX} blocked scan-error pull-request range is incomplete\n`);
});

await test("pull-request screens a declared range, and blocks it when the term is in one of its IDs", async (t) => {
  const fx = gateFixture(t);
  const { first, second } = twoCommits(fx.repo);
  const clean = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PUBLIC_SAFETY_BASE: first, PUBLIC_SAFETY_HEAD: second, RHINO_GATE_SURFACE: "pull-request" })
  );
  assert.equal(clean.status, EXIT_CLEAN);
  assert.ok(clean.out.endsWith(`${PREFIX} pull-request: clean\n`));
  writeFileSync(
    path.join(fx.here, "public-safety", "shape-terms.txt"),
    `maintainer-path\tliteral\t${second.slice(0, SHORT_PREFIX_LENGTH)}\n`
  );
  const held = await gateRun(
    t,
    fx.here,
    gateEnv(fx, { PUBLIC_SAFETY_BASE: first, PUBLIC_SAFETY_HEAD: second, RHINO_GATE_SURFACE: "pull-request" })
  );
  assert.equal(held.status, EXIT_BLOCKED);
  assert.match(held.err, /ref: blocked/u);
});

await test("pull-request with nothing declared screens the checked-out ref and the tracked tree", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  const clean = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "pull-request" }));
  assert.equal(clean.status, EXIT_CLEAN);
  assert.ok(clean.out.endsWith(`${PREFIX} pull-request: clean\n`));
  gitIn(fx.repo, ["checkout", "-q", "-b", TERM]);
  const branch = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "pull-request" }));
  assert.equal(branch.status, EXIT_BLOCKED);
  assert.match(branch.err, /ref: blocked/u);
});

await test("main screens the ref and head message, and refuses an unreadable ref or unborn head", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  const clean = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "main" }));
  assert.equal(clean.status, EXIT_CLEAN);
  assert.ok(clean.out.endsWith(`${PREFIX} main: clean\n`));
  const bin = gitStandIn(path.join(fx.base, "bin"), [
    { lines: ["exit 128"], match: "symbolic-ref" },
    { lines: ["exit 128"], match: "rev-parse --short" },
  ]);
  const noRef = await gateRun(t, fx.here, gateEnv(fx, { PATH: pathWith(bin), RHINO_GATE_SURFACE: "main" }));
  assert.equal(noRef.err, `${PREFIX} blocked scan-error cannot read the ref name\n`);
  gitIn(fx.repo, ["checkout", "-q", "-b", TERM]);
  const heldRef = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "main" }));
  assert.equal(heldRef.status, EXIT_BLOCKED);
  assert.match(heldRef.err, /ref: blocked/u);
  const unborn = gateFixture(t);
  const noMessage = await gateRun(t, unborn.here, gateEnv(unborn, { RHINO_GATE_SURFACE: "main" }));
  assert.equal(noMessage.status, EXIT_SCAN_ERROR);
  assert.equal(noMessage.err, `${PREFIX} blocked scan-error cannot read the head commit message\n`);
});

await test("pre-push refuses a run with no declared range, and one with only one end declared", async (t) => {
  const fx = gateFixture(t);
  const { first } = twoCommits(fx.repo);
  const none = await gateRun(t, fx.here, gateEnv(fx, { RHINO_GATE_SURFACE: "pre-push" }));
  assert.equal(none.status, EXIT_SCAN_ERROR);
  assert.equal(none.err, `${PREFIX} blocked scan-error pre-push received no declared range\n`);
  const onlyBase = await gateRun(t, fx.here, pushEnv(fx, first, ""));
  assert.equal(onlyBase.err, `${PREFIX} blocked scan-error pre-push received no declared range\n`);
});

await test("pre-push passes a clean range, and blocks a term in a message, a name, or content", async (t) => {
  const fx = gateFixture(t);
  const { first, second } = twoCommits(fx.repo);
  const clean = await gateRun(t, fx.here, pushEnv(fx, first, second));
  assert.equal(clean.status, EXIT_CLEAN);
  assert.ok(clean.out.endsWith(`${PREFIX} pre-push: clean\n`));

  const messaged = commitFile(fx.repo, "docs/messaged.md", "ordinary text\n", `message holds ${TERM}`);
  const inMessage = await gateRun(t, fx.here, pushEnv(fx, second, messaged));
  assert.equal(inMessage.status, EXIT_BLOCKED);
  assert.match(inMessage.err, /commit: blocked/u);

  const named = commitFile(fx.repo, `docs/${TERM}.md`, "ordinary text\n", "named");
  const inName = await gateRun(t, fx.here, pushEnv(fx, messaged, named));
  assert.equal(inName.status, EXIT_BLOCKED);
  assert.match(inName.err, /diff: blocked/u);

  const body = commitFile(fx.repo, "docs/body.md", `added ${TERM}\n`, "body");
  const inContent = await gateRun(t, fx.here, pushEnv(fx, named, body));
  assert.equal(inContent.status, EXIT_BLOCKED);
  assert.match(inContent.err, /diff: blocked/u);
});

await test("pre-push passes a range that only deletes, and one that only adds an empty file", async (t) => {
  const fx = gateFixture(t);
  const { second } = twoCommits(fx.repo);
  gitIn(fx.repo, ["rm", "-q", "docs/base.md"]);
  gitIn(fx.repo, ["commit", "-q", "-m", "delete base"]);
  const deleted = gitIn(fx.repo, ["rev-parse", "HEAD"]);
  const onlyDeletes = await gateRun(t, fx.here, pushEnv(fx, second, deleted));
  assert.equal(onlyDeletes.status, EXIT_CLEAN);
  assert.ok(onlyDeletes.out.endsWith(`${PREFIX} pre-push: clean\n`));
  const emptied = commitFile(fx.repo, "docs/empty.md", "", "empty file");
  const emptyAdd = await gateRun(t, fx.here, pushEnv(fx, deleted, emptied));
  assert.equal(emptyAdd.status, EXIT_CLEAN);
  assert.ok(emptyAdd.out.endsWith(`${PREFIX} pre-push: clean\n`));
});

await test("pre-push screens a merge resolution, and a binary addition as whole content", async (t) => {
  const fx = gateFixture(t);
  const base = commitFile(fx.repo, "docs/shared.md", "base line\n", "base");
  const mainBranch = gitIn(fx.repo, ["symbolic-ref", "--short", "HEAD"]);
  gitIn(fx.repo, ["checkout", "-q", "-b", "feature"]);
  commitFile(fx.repo, "docs/shared.md", "feature line\n", "feature");
  gitIn(fx.repo, ["checkout", "-q", mainBranch]);
  commitFile(fx.repo, "docs/shared.md", "main line\n", "main");
  assert.throws(() => gitIn(fx.repo, ["merge", "-q", "--no-ff", "feature"]));
  writeRepoFile(fx.repo, "docs/shared.md", "resolved line\n");
  gitIn(fx.repo, ["add", "--", "docs/shared.md"]);
  gitIn(fx.repo, ["commit", "-q", "--no-edit"]);
  const merged = gitIn(fx.repo, ["rev-parse", "HEAD"]);
  const mergeRun = await gateRun(t, fx.here, pushEnv(fx, base, merged));
  assert.equal(mergeRun.status, EXIT_CLEAN);
  assert.ok(mergeRun.out.endsWith(`${PREFIX} pre-push: clean\n`));

  const binary = commitFile(fx.repo, "docs/blob.dat", "\0ordinary binary\n", "binary");
  const binaryClean = await gateRun(t, fx.here, pushEnv(fx, merged, binary));
  assert.equal(binaryClean.status, EXIT_CLEAN);
  const heldBinary = commitFile(fx.repo, "docs/held.dat", `\0held ${TERM}\n`, "held binary");
  const binaryHeld = await gateRun(t, fx.here, pushEnv(fx, binary, heldBinary));
  assert.equal(binaryHeld.status, EXIT_BLOCKED);
  assert.match(binaryHeld.err, /diff: blocked/u);
});

await test("pre-push refuses a range whose end is not a commit ID, or whose commits cannot be read", async (t) => {
  const fx = gateFixture(t);
  const { first, second } = twoCommits(fx.repo);
  const badBase = await gateRun(t, fx.here, pushEnv(fx, "not-a-commit", second));
  assert.equal(badBase.status, EXIT_SCAN_ERROR);
  assert.equal(
    badBase.err,
    `${PREFIX} blocked scan-error range input is not a commit ID\n` +
      `${PREFIX} blocked scan-error cannot read the range's messages\n`
  );
  const badHead = await gateRun(t, fx.here, pushEnv(fx, first, "not-a-commit"));
  assert.equal(badHead.err, badBase.err);
  const unknown = await gateRun(t, fx.here, pushEnv(fx, MISSING_COMMIT, second));
  assert.equal(unknown.status, EXIT_SCAN_ERROR);
  assert.equal(unknown.err, `${PREFIX} blocked scan-error cannot read the range's messages\n`);
});

await test("pre-push blocks a range whose ref IDs hold the term, before any commit is read", async (t) => {
  const fx = gateFixture(t);
  const { first, second } = twoCommits(fx.repo);
  writeFileSync(
    path.join(fx.here, "public-safety", "shape-terms.txt"),
    `maintainer-path\tliteral\t${second.slice(0, SHORT_PREFIX_LENGTH)}\n`
  );
  const run = await gateRun(t, fx.here, pushEnv(fx, first, second));
  assert.equal(run.status, EXIT_BLOCKED);
  assert.match(run.err, /ref: blocked/u);
});

await test("the gate refuses an uncreatable temporary directory, and uses the default when unset", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  const message = { PUBLIC_SAFETY_MESSAGE: "an ordinary declared message", RHINO_GATE_SURFACE: "commit-msg" };
  const absent = await gateRun(t, fx.here, gateEnv(fx, { ...message, TMPDIR: path.join(fx.base, "absent") }));
  assert.equal(absent.status, EXIT_SCAN_ERROR);
  assert.equal(absent.err, `${PREFIX} blocked scan-error cannot create a working directory\n`);
  const defaulted = await gateRun(t, fx.here, gateEnv(fx, { ...message, TMPDIR: undefined }));
  assert.equal(defaulted.status, EXIT_CLEAN);
  assert.ok(defaulted.out.endsWith(`${PREFIX} commit-msg: clean\n`));
});

await test("a failure the gate does not expect is refused as a scan error, never a clean pass", async (t) => {
  const fx = gateFixture(t);
  commitFile(fx.repo, "docs/notes.md", "ordinary text\n", "notes");
  const env = gateEnv(fx, { PUBLIC_SAFETY_MESSAGE: "an ordinary declared message", RHINO_GATE_SURFACE: "commit-msg" });
  Object.defineProperty(env, "PUBLIC_SAFETY_UNREADABLE", {
    enumerable: true,
    get() {
      throw new TypeError("injected environment failure");
    },
  });
  const run = await gateRun(t, fx.here, env);
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.equal(run.err, `${PREFIX} blocked scan-error the gate failed unexpectedly\n`);
  assert.equal(run.out, "");
});
