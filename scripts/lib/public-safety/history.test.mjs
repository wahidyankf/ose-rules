// The range history: the staged additions of each commit, the merge and binary cases, and every refusal a Git producer
// that fails, or a directory that cannot be written, causes.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { addRangeHistory } from "./history.mjs";
import { newScope, ScanError } from "./scan.mjs";
import {
  commitFile,
  gitIn,
  gitStandIn,
  initRepo,
  isolatedEnv,
  pathWith,
  tempDir,
  writeRepoFile,
} from "./test-harness.mjs";

const SHORT_COMMIT_LENGTH = 12;
const RANGE_ORDINAL = 1;

/**
 * A repository with one base commit, and an empty lists directory the range's history is staged under.
 * @param {import("node:test").TestContext} t
 * @returns {{ base: string, first: string, lists: string, repo: string }}
 */
function historyFixture(t) {
  const base = tempDir(t);
  const repo = path.join(base, "repo");
  initRepo(repo);
  const first = commitFile(repo, "docs/base.md", "base line\n", "base");
  const lists = path.join(base, "lists");
  mkdirSync(lists);
  return { base, first, lists, repo };
}

/**
 * The scope a history run reads under, with an optional PATH stand-in directory first on it.
 * @param {string} repo
 * @param {string} [dir]
 * @returns {import("./scan.mjs").Scope}
 */
function historyScope(repo, dir) {
  return newScope({ cwd: repo, env: isolatedEnv(dir === undefined ? {} : { PATH: pathWith(dir) }) });
}

/**
 * Asserts that a history run refuses with the given scan error.
 * @param {Promise<unknown>} run
 * @param {string} message
 */
async function assertRefused(run, message) {
  await assert.rejects(run, (caught) => caught instanceof ScanError && caught.message === message);
}

await test("a range whose commits or empty tree cannot be read refuses", async (t) => {
  const fx = historyFixture(t);
  const head = commitFile(fx.repo, "docs/next.md", "next line\n", "next");
  const noCount = gitStandIn(path.join(fx.base, "no-count"), [{ lines: ["exit 128"], match: "--count" }]);
  await assertRefused(
    addRangeHistory(historyScope(fx.repo, noCount), fx.lists, fx.first, head, RANGE_ORDINAL),
    "cannot count the range's commits"
  );
  const noTree = gitStandIn(path.join(fx.base, "no-tree"), [{ lines: ["exit 128"], match: "hash-object" }]);
  await assertRefused(
    addRangeHistory(historyScope(fx.repo, noTree), fx.lists, fx.first, head, RANGE_ORDINAL),
    "cannot resolve the empty tree"
  );
});

await test("a merge is screened as its resolution: the lines the merge adds are staged under the merge", async (t) => {
  const fx = historyFixture(t);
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
  const history = await addRangeHistory(historyScope(fx.repo), fx.lists, fx.first, merged, RANGE_ORDINAL);
  const staged = path.join(history.history, merged.slice(0, SHORT_COMMIT_LENGTH), "docs", "shared.md");
  assert.equal(readFileSync(staged, "latin1"), "resolved line\n");
  assert.notEqual(history.files, undefined);
});

await test("a binary addition is staged as its whole blob, and an unreadable blob refuses", async (t) => {
  const fx = historyFixture(t);
  const head = commitFile(fx.repo, "docs/blob.dat", "\0binary text\n", "binary");
  const history = await addRangeHistory(historyScope(fx.repo), fx.lists, fx.first, head, RANGE_ORDINAL);
  const staged = path.join(history.history, head.slice(0, SHORT_COMMIT_LENGTH), "docs", "blob.dat");
  assert.equal(readFileSync(staged, "latin1"), "\0binary text\n");
  const noBlob = gitStandIn(path.join(fx.base, "no-blob"), [{ lines: ["exit 128"], match: "cat-file" }]);
  await assertRefused(
    addRangeHistory(historyScope(fx.repo, noBlob), fx.lists, fx.first, head, RANGE_ORDINAL),
    "cannot read a binary addition"
  );
});

await test("a history directory that cannot be created refuses the range", async (t) => {
  const fx = historyFixture(t);
  const head = commitFile(fx.repo, "docs/next.md", "next line\n", "next");
  writeFileSync(path.join(fx.lists, "history"), "a file where a directory belongs");
  await assertRefused(
    addRangeHistory(historyScope(fx.repo), fx.lists, fx.first, head, RANGE_ORDINAL),
    "cannot stage a commit's additions"
  );
  assert.equal(existsSync(path.join(fx.lists, "history", head.slice(0, SHORT_COMMIT_LENGTH))), false);
});

await test("a commit whose diff or change list cannot be read refuses", async (t) => {
  const fx = historyFixture(t);
  const head = commitFile(fx.repo, "docs/next.md", "next line\n", "next");
  const noDiff = gitStandIn(path.join(fx.base, "no-diff"), [{ lines: ["exit 128"], match: "-U0" }]);
  await assertRefused(
    addRangeHistory(historyScope(fx.repo, noDiff), fx.lists, fx.first, head, RANGE_ORDINAL),
    "cannot read a commit's additions"
  );
  const noChanges = gitStandIn(path.join(fx.base, "no-changes"), [{ lines: ["exit 128"], match: "--name-status" }]);
  await assertRefused(
    addRangeHistory(historyScope(fx.repo, noChanges), fx.lists, fx.first, head, RANGE_ORDINAL),
    "cannot list a commit's changes"
  );
});

await test("a range of empty commits stages nothing, so neither list file is named", async (t) => {
  const fx = historyFixture(t);
  gitIn(fx.repo, ["commit", "-q", "--allow-empty", "-m", "empty"]);
  const head = gitIn(fx.repo, ["rev-parse", "HEAD"]);
  const history = await addRangeHistory(historyScope(fx.repo), fx.lists, fx.first, head, RANGE_ORDINAL);
  assert.equal(history.files, undefined);
  assert.equal(history.names, undefined);
});
