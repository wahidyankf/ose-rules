// The gate: decides what is outbound at each surface, collects it from Git, and hands it to the leaf. The leaf decides
// whether any of it is prohibited.
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { addRangeHistory, nulList } from "./history.mjs";
import { runPreflight } from "./preflight.mjs";
import {
  assertCount,
  newScope,
  osName,
  readAll,
  run,
  scanError,
  ScanError,
  SCAN_PREFIX,
  withInterruptWatch,
} from "./scan.mjs";
import { byteString, bytesOf, isCommitId, splitNul, stripNewlines, utf8ByteString } from "./text.mjs";

/** The surfaces the gate accepts. A surface outside this set is refused rather than silently scanned. */
export const SURFACES = new Set(["commit-msg", "pre-commit", "pre-push", "pull-request", "main"]);
const LEAF_NAME = "outbound-preflight.mjs";
const TERM_SET_DIR = "public-safety";
const TERM_SET_NAME = "shape-terms.txt";
const DEFAULT_TEMPORARY_DIRECTORY = "/tmp";
const NEWLINE = "\n";
const EXIT_SCAN_ERROR = 2;

/**
 * The state of one gate run.
 * @typedef {{
 *   args: (string | Buffer)[],
 *   defaultTerms: string,
 *   historyArgs: string[],
 *   historyDir: string,
 *   listCount: number,
 *   lists: string,
 *   scope: import("./scan.mjs").Scope,
 * }} Gate
 */

/**
 * Runs Git in the repository root and returns its status and bytes.
 * @param {Gate} gate
 * @param {readonly string[]} args
 * @returns {Promise<import("./scan.mjs").Reply>}
 */
function git(gate, args) {
  return run(gate.scope, "git", args);
}

/**
 * Tells whether a listed path names a regular file, as `[[ -f ]]` does. The name must be UTF-8 to be read at all.
 * @param {string} root
 * @param {string} record
 * @returns {boolean}
 */
function isRegularFile(root, record) {
  try {
    return statSync(path.resolve(root, osName(record))).isFile();
  } catch {
    return false;
  }
}

/**
 * Runs the leaf over the arguments gathered so far, then clears them. No arguments is a clean run with nothing to screen.
 * @param {Gate} gate
 * @param {string} surface
 * @returns {Promise<number>}
 */
async function leaf(gate, surface) {
  const { args } = gate;
  gate.args = [];
  if (args.length === 0) {
    return 0;
  }
  return runPreflight(["--surface", surface, ...args], { defaultTerms: gate.defaultTerms, scope: gate.scope });
}

/**
 * Runs the leaf over the range history, from inside the staging directory so each finding names its commit and path.
 * @param {Gate} gate
 * @param {string} surface
 * @returns {Promise<number>}
 */
async function historyLeaf(gate, surface) {
  if (gate.historyArgs.length === 0) {
    return 0;
  }
  const scope = { ...gate.scope, cwd: gate.historyDir };
  return runPreflight(["--surface", surface, ...gate.historyArgs], { defaultTerms: gate.defaultTerms, scope });
}

/**
 * Lists the tracked tree, or the staged additions, and hands the paths to the leaf. A path is outbound as content and
 * as a name, and a listing that fails or ends early refuses the scan.
 * @param {Gate} gate
 * @param {readonly string[]} args
 */
async function addPaths(gate, args) {
  gate.listCount += 1;
  const { listCount: ordinal } = gate;
  const listed = await git(gate, args);
  if (listed.status !== 0) {
    scanError("cannot list the paths to scan");
  }
  const { records, tail } = splitNul(byteString(listed.stdout));
  if (tail !== "") {
    scanError("the path listing ends before its last path");
  }
  /** @type {string[]} */
  const files = [];
  /** @type {string[]} */
  const names = [];
  let seen = 0;
  for (const record of readAll(gate.scope, "paths", records)) {
    seen += 1;
    names.push(record);
    if (isRegularFile(gate.scope.cwd, record)) {
      files.push(record);
    }
  }
  assertCount(seen, records.length, "the path listing ends before its last path");
  const filesFile = path.join(gate.lists, `files-${ordinal}`);
  const namesFile = path.join(gate.lists, `names-${ordinal}`);
  writeFileSync(filesFile, nulList(files));
  writeFileSync(namesFile, nulList(names));
  if (files.length > 0) {
    gate.args.push("--file-list", filesFile);
  }
  if (names.length > 0) {
    gate.args.push("--names-list", namesFile);
  }
}

/**
 * The ref name the run is on: the branch, or the short commit when HEAD is detached.
 * @param {Gate} gate
 * @returns {Promise<string | undefined>}
 */
async function currentRef(gate) {
  const symbolic = await git(gate, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (symbolic.status === 0) {
    return stripNewlines(byteString(symbolic.stdout));
  }
  const revision = await git(gate, ["rev-parse", "--short", "HEAD"]);
  return revision.status === 0 ? stripNewlines(byteString(revision.stdout)) : undefined;
}

/**
 * Adds the ref name and the head commit message as text inputs.
 * @param {Gate} gate
 */
async function headInputs(gate) {
  const ref = await currentRef(gate);
  if (ref === undefined) {
    scanError("cannot read the ref name");
  }
  const message = await git(gate, ["log", "-1", "--format=%B", "HEAD"]);
  if (message.status !== 0) {
    scanError("cannot read the head commit message");
  }
  gate.args.push("--text", bytesOf(ref), "--text", bytesOf(stripNewlines(byteString(message.stdout))));
}

/**
 * Adds the messages of a range as one text input. An invalid range prints its own refusal first, as the shell did.
 * @param {Gate} gate
 * @param {string} base
 * @param {string} head
 */
async function rangeText(gate, base, head) {
  if (!isCommitId(base) || !isCommitId(head)) {
    gate.scope.sinks.err(`${SCAN_PREFIX} blocked scan-error range input is not a commit ID${NEWLINE}`);
    scanError("cannot read the range's messages");
  }
  const messages = await git(gate, ["log", "--format=%B", `${base}..${head}`]);
  if (messages.status !== 0) {
    scanError("cannot read the range's messages");
  }
  gate.args.push("--text", bytesOf(stripNewlines(byteString(messages.stdout))));
}

/**
 * Screens a range commit by commit: its ref, its messages, its tree of additions, and the history staged from it.
 * @param {Gate} gate
 * @param {string} base
 * @param {string} head
 * @returns {Promise<number>}
 */
async function screenRange(gate, base, head) {
  gate.args.push("--text", base, "--text", head);
  const ref = await leaf(gate, "ref");
  if (ref !== 0) {
    return ref;
  }
  await rangeText(gate, base, head);
  const commits = await leaf(gate, "commit");
  if (commits !== 0) {
    return commits;
  }
  gate.listCount += 1;
  const history = await addRangeHistory(gate.scope, gate.lists, base, head, gate.listCount);
  gate.historyDir = history.history;
  if (history.files !== undefined) {
    gate.historyArgs.push("--file-list", history.files);
  }
  if (history.names !== undefined) {
    gate.args.push("--names-list", history.names);
  }
  const diff = await leaf(gate, "diff");
  if (diff !== 0) {
    return diff;
  }
  return historyLeaf(gate, "diff");
}

/**
 * The pull-request surface: a message, a declared range, or the head of the checked-out tree.
 * @param {Gate} gate
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number>}
 */
async function pullRequest(gate, env) {
  const message = env.PUBLIC_SAFETY_MESSAGE;
  const base = env.PUBLIC_SAFETY_BASE ?? "";
  const head = env.PUBLIC_SAFETY_HEAD ?? "";
  if (message !== undefined) {
    gate.args.push("--text", utf8ByteString(message));
    return leaf(gate, "commit");
  }
  if (base !== "" || head !== "") {
    if (base === "" || head === "") {
      scanError("pull-request range is incomplete");
    }
    return screenRange(gate, base, head);
  }
  await headInputs(gate);
  const ref = await leaf(gate, "ref");
  if (ref !== 0) {
    return ref;
  }
  await addPaths(gate, ["ls-files", "-z"]);
  return leaf(gate, "baseline");
}

/**
 * The commit-msg surface: the declared message and the ref name.
 * @param {Gate} gate
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number>}
 */
async function commitMessage(gate, env) {
  const message = env.PUBLIC_SAFETY_MESSAGE;
  if (message === undefined) {
    scanError("commit-msg received no declared message");
  }
  const ref = await currentRef(gate);
  if (ref === undefined) {
    scanError("cannot read the ref name");
  }
  gate.args.push("--text", utf8ByteString(message), "--text", bytesOf(ref));
  return leaf(gate, "commit");
}

/**
 * Runs the surface's stages in the shell's order. A nonzero status ends the run with that status.
 * @param {Gate} gate
 * @param {string} surface
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number>}
 */
async function dispatch(gate, surface, env) {
  if (surface === "commit-msg") {
    return commitMessage(gate, env);
  }
  if (surface === "pre-commit") {
    await addPaths(gate, ["ls-files", "-z"]);
    const tracked = await leaf(gate, "baseline");
    if (tracked !== 0) {
      return tracked;
    }
    await addPaths(gate, ["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"]);
    return leaf(gate, "diff");
  }
  if (surface === "pre-push") {
    const base = env.PUBLIC_SAFETY_BASE ?? "";
    const head = env.PUBLIC_SAFETY_HEAD ?? "";
    if (base === "" || head === "") {
      scanError("pre-push received no declared range");
    }
    return screenRange(gate, base, head);
  }
  if (surface === "pull-request") {
    return pullRequest(gate, env);
  }
  await headInputs(gate);
  const ref = await leaf(gate, "ref");
  if (ref !== 0) {
    return ref;
  }
  await addPaths(gate, ["ls-files", "-z"]);
  return leaf(gate, "baseline");
}

/**
 * The gate's steps in order: the repository, the leaf, the surface, the working directory, and the dispatch.
 * @param {import("./scan.mjs").Scope} base
 * @param {string} here
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number>}
 */
async function gateRun(base, here, env) {
  const top = await run(base, "git", ["-C", here, "rev-parse", "--show-toplevel"]);
  if (top.status !== 0) {
    scanError("not inside a Git repository");
  }
  const root = stripNewlines(byteString(top.stdout));
  if (!existsSync(path.join(here, LEAF_NAME))) {
    scanError("the leaf wrapper is missing or not executable");
  }
  const surface = env.RHINO_GATE_SURFACE ?? "";
  if (surface === "") {
    scanError("RHINO_GATE_SURFACE is unset");
  }
  if (!SURFACES.has(surface)) {
    scanError("RHINO_GATE_SURFACE is not a known surface");
  }
  const scope = { ...base, cwd: root };
  const temporary = env.TMPDIR === undefined || env.TMPDIR === "" ? DEFAULT_TEMPORARY_DIRECTORY : env.TMPDIR;
  let lists;
  try {
    lists = mkdtempSync(path.join(temporary, "public-safety-lists."));
  } catch {
    scanError("cannot create a working directory");
  }
  try {
    /** @type {Gate} */
    const gate = {
      args: [],
      defaultTerms: path.join(here, TERM_SET_DIR, TERM_SET_NAME),
      historyArgs: [],
      historyDir: "",
      listCount: 0,
      lists,
      scope,
    };
    const status = await dispatch(gate, surface, env);
    if (status !== 0) {
      return status;
    }
    scope.sinks.out(Buffer.from(`${SCAN_PREFIX} ${surface}: clean${NEWLINE}`));
    return 0;
  } finally {
    rmSync(lists, { force: true, recursive: true });
  }
}

/**
 * Runs the gate for one surface. A refusal is written as a scan error, and the working directory is removed. A caller
 * that passes sinks receives the output in place of the process streams.
 * @param {{ env: NodeJS.ProcessEnv, here: string, sinks?: import("./scan.mjs").Sinks }} input
 * @returns {Promise<number>}
 */
export async function runCheck(input) {
  const { env, here, sinks } = input;
  const base = newScope({ cwd: here, env, sinks });
  return withInterruptWatch(base, async () => {
    try {
      return await gateRun(base, here, env);
    } catch (error) {
      const message = error instanceof ScanError ? error.message : "the gate failed unexpectedly";
      base.sinks.err(`${SCAN_PREFIX} blocked scan-error ${message}${NEWLINE}`);
      return EXIT_SCAN_ERROR;
    }
  });
}
