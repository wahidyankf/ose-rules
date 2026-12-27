// The range history: every commit in a pushed or merged range is outbound on its own, because a later commit can delete
// a value that every clone still carries. Each commit contributes only the lines it added, so content the range did not
// touch is never rescreened.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertCount, eachInTurn, osName, readAll, run, scanError } from "./scan.mjs";
import { addedLines, byteString, bytesOf, isCommitId, splitNul, stripNewlines } from "./text.mjs";

const EMPTY_TREE_SOURCE = "/dev/null";
const SHORT_COMMIT_LENGTH = 12;
const RENAME_PREFIX = "R";

/**
 * One changed path of a commit: its status letter, its old name, and its new name.
 * @typedef {{ next: string, old: string, status: string }} Change
 */

/**
 * The lists a range leaves for the leaf: the staged files to screen in the history directory, and the names screened
 * as text. An absent list is empty.
 * @typedef {{ files: string | undefined, history: string, names: string | undefined }} History
 */

/**
 * Parses the change records `git diff --name-status -z` writes. A record is a status, an old name, and, for a rename,
 * a new name. A record cut short refuses the scan.
 * @param {string} text
 * @returns {Change[]}
 */
export function parseChanges(text) {
  const { records, tail } = splitNul(text);
  const tokens = tail === "" ? records : [...records, tail];
  const terminated = records.length;
  /** @type {Change[]} */
  const changes = [];
  let index = 0;
  while (index < tokens.length) {
    const [status = ""] = tokens.slice(index, index + 1);
    index += 1;
    if (index >= terminated) {
      scanError("a commit's change list is truncated");
    }
    const [old = ""] = tokens.slice(index, index + 1);
    index += 1;
    let next = old;
    if (status.startsWith(RENAME_PREFIX)) {
      if (index >= terminated) {
        scanError("a commit's change list is truncated");
      }
      [next = ""] = tokens.slice(index, index + 1);
      index += 1;
    }
    changes.push({ next, old, status });
  }
  return changes;
}

/**
 * Joins strings into the NUL-delimited form a list file holds.
 * @param {readonly string[]} items
 * @returns {Buffer}
 */
export function nulList(items) {
  return bytesOf(items.map((item) => `${item}\0`).join(""));
}

/**
 * Lists a range's commits, the number the range holds, and the empty tree's ID.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} base
 * @param {string} head
 * @returns {Promise<{ commits: string[], emptyTree: string, expected: number }>}
 */
async function rangeCommits(scope, base, head) {
  const range = `${base}..${head}`;
  const listed = await run(scope, "git", ["rev-list", "--reverse", range]);
  if (listed.status !== 0) {
    scanError("cannot list the range's commits");
  }
  const counted = await run(scope, "git", ["rev-list", "--count", range]);
  if (counted.status !== 0) {
    scanError("cannot count the range's commits");
  }
  const emptied = await run(scope, "git", ["hash-object", "-t", "tree", EMPTY_TREE_SOURCE]);
  if (emptied.status !== 0) {
    scanError("cannot resolve the empty tree");
  }
  return {
    commits: stripNewlines(byteString(listed.stdout))
      .split("\n")
      .filter((commit) => commit !== ""),
    emptyTree: stripNewlines(byteString(emptied.stdout)),
    expected: Number(stripNewlines(byteString(counted.stdout))),
  };
}

/**
 * The diff a commit's changes are read from: a merge's remerge diff, or the diff from its first parent. A root commit
 * is compared with the empty tree.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} commit
 * @param {string} emptyTree
 * @returns {Promise<string[]>}
 */
async function diffFor(scope, commit, emptyTree) {
  const merge = await run(scope, "git", ["rev-parse", "--quiet", "--verify", `${commit}^2`]);
  if (merge.status === 0) {
    return ["show", "--format=", "--remerge-diff", commit];
  }
  const parent = await run(scope, "git", ["rev-parse", "--quiet", "--verify", `${commit}^1`]);
  const parentId = parent.status === 0 ? stripNewlines(byteString(parent.stdout)) : emptyTree;
  return ["diff", parentId, commit];
}

/**
 * The bytes a binary change adds: the whole blob, since a text diff cannot show it.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} commit
 * @param {string} next - an operating-system name
 * @returns {Promise<Buffer>}
 */
async function binaryBlob(scope, commit, next) {
  const blob = await run(scope, "git", ["cat-file", "blob", `${commit}:${next}`]);
  if (blob.status !== 0) {
    scanError("cannot read a binary addition");
  }
  return blob.stdout;
}

/**
 * Stages the lines one changed path of a commit adds. Returns the entry the file list names when it adds any.
 * @param {{ history: string, scope: import("./scan.mjs").Scope }} context
 * @param {{ commit: string, diffArgs: readonly string[], short: string }} commit
 * @param {Change} change
 * @returns {Promise<string | undefined>}
 */
async function stageChange(context, commit, change) {
  const { history, scope } = context;
  const { commit: id, diffArgs, short } = commit;
  const next = osName(change.next);
  const out = path.join(history, short, next);
  try {
    mkdirSync(path.dirname(out), { recursive: true });
  } catch {
    scanError("cannot stage a commit's additions");
  }
  const diff = await run(scope, "git", [
    ...diffArgs,
    "-M",
    "-U0",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--",
    `:(literal)${osName(change.old)}`,
    `:(literal)${next}`,
  ]);
  if (diff.status !== 0) {
    scanError("cannot read a commit's additions");
  }
  const added = addedLines(byteString(diff.stdout));
  const content = added.binary ? await binaryBlob(scope, id, next) : bytesOf(added.text);
  writeFileSync(out, content);
  if (content.length === 0) {
    rmSync(out, { force: true });
    return;
  }
  return `${short}/${change.next}`;
}

/**
 * Writes the two list files a range leaves, and names those that hold entries.
 * @param {string} lists
 * @param {number} ordinal
 * @param {string} history
 * @param {readonly string[]} fileEntries
 * @param {readonly string[]} nameEntries
 * @returns {History}
 */
function listsFor(lists, ordinal, history, fileEntries, nameEntries) {
  const filesFile = path.join(lists, `files-${ordinal}`);
  const namesFile = path.join(lists, `names-${ordinal}`);
  const files = fileEntries.length > 0;
  const names = nameEntries.length > 0;
  if (files) {
    writeFileSync(filesFile, nulList(fileEntries));
  }
  if (names) {
    writeFileSync(namesFile, nulList(nameEntries));
  }
  return { files: files ? filesFile : undefined, history, names: names ? namesFile : undefined };
}

/**
 * Screens the commits of a range one by one, and stages the lines each adds under the lists directory.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} lists - the gate's working directory
 * @param {string} base - the range's base commit
 * @param {string} head - the range's head commit
 * @param {number} ordinal - the number this range's list files carry
 * @returns {Promise<History>}
 */
export async function addRangeHistory(scope, lists, base, head, ordinal) {
  if (!isCommitId(base) || !isCommitId(head)) {
    scanError("range input is not a commit ID");
  }
  const { commits, emptyTree, expected } = await rangeCommits(scope, base, head);
  const history = path.join(lists, "history");
  /** @type {string[]} */
  const fileEntries = [];
  /** @type {string[]} */
  const nameEntries = [];
  let handled = 0;
  await eachInTurn(readAll(scope, "commits", commits), async (id) => {
    handled += 1;
    const commit = {
      commit: id,
      diffArgs: await diffFor(scope, id, emptyTree),
      short: id.slice(0, SHORT_COMMIT_LENGTH),
    };
    const changed = await run(scope, "git", [...commit.diffArgs, "-M", "--name-status", "-z", "--diff-filter=ACMR"]);
    if (changed.status !== 0) {
      scanError("cannot list a commit's changes");
    }
    const changes = parseChanges(byteString(changed.stdout));
    let seen = 0;
    await eachInTurn(readAll(scope, "changes", changes), async (change) => {
      seen += 1;
      nameEntries.push(change.old, change.next);
      const entry = await stageChange({ history, scope }, commit, change);
      if (entry !== undefined) {
        fileEntries.push(entry);
      }
    });
    assertCount(seen, changes.length, "a commit's change list ends before its last record");
  });
  assertCount(handled, expected, "the range's commit list ends before its last commit");
  return listsFor(lists, ordinal, history, fileEntries, nameEntries);
}
