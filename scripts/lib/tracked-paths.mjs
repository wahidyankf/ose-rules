import fs from "node:fs";
import path from "node:path";
import { capture, envWithout, linesOf, stdio, stripTrailingNewlines } from "./process.mjs";

// A signal stops the run with the status a shell reports for it, after the scratch directory is removed.
/** @type {NodeJS.Signals[]} */
const SIGNALS = ["SIGHUP", "SIGINT", "SIGTERM"];
const EXIT_FAILURE = 1;
// The copy of the index keeps only the paths the guard does not refuse: the one template each consumer may keep,
// and only outside a protected folder.
const KEPT_PATHSPECS = [
  ":(glob)**/.env.example",
  ":(exclude,glob,icase)**/secrets/**",
  ":(exclude,glob,icase)**/credentials/**",
];

/**
 * The Git commands a run uses. A test replaces them to reach the failure paths a healthy repository never hits.
 * @typedef {{ capture: typeof capture }} Commands
 */

/** @type {Commands} */
const DEFAULT_COMMANDS = { capture };

/**
 * Builds the handler for a signal: it removes the scratch directory, then lets the signal end the process with its
 * default action, so the shell reports the status for that signal.
 * @param {NodeJS.Signals} signal
 * @param {() => void} cleanup
 * @param {(pid: number, name: NodeJS.Signals) => void} [kill] - sends the signal once the listener is removed
 * @returns {() => void}
 */
export function signalHandler(signal, cleanup, kill = (pid, name) => process.kill(pid, name)) {
  function onSignal() {
    cleanup();
    process.removeListener(signal, onSignal);
    kill(process.pid, signal);
  }
  return onSignal;
}

/**
 * The guard's steps after the scratch directory exists and the signal handlers are in place.
 * @param {{ root: string, env: NodeJS.ProcessEnv, io: typeof stdio, commands: Commands, scratch: string,
 *   indexPath: string, trackedAny: boolean }} run
 * @returns {Promise<number>}
 */
async function guard({ root, env, io, commands, scratch, indexPath, trackedAny }) {
  const copyPath = path.join(scratch, "index");
  try {
    fs.copyFileSync(path.resolve(root, indexPath), copyPath);
  } catch {
    io.err(`cp: cannot copy ${indexPath}\n`);
    return EXIT_FAILURE;
  }
  const selectors = await commands.capture("git", ["rev-parse", "--local-env-vars"], { cwd: root, env });
  io.err(selectors.stderr);
  const scrubbed = envWithout(env, selectors.status === 0 ? linesOf(selectors.stdout) : []);
  const copyEnv = { ...scrubbed, GIT_INDEX_FILE: copyPath };

  const listed = await commands.capture("git", ["ls-files", "-z", "--", ...KEPT_PATHSPECS], {
    cwd: root,
    env: copyEnv,
  });
  io.err(listed.stderr);
  const removed = await commands.capture("git", ["update-index", "-z", "--force-remove", "--stdin"], {
    cwd: root,
    env: copyEnv,
    input: listed.stdout,
  });
  io.err(removed.stderr);
  // A pipeline reports the status of its rightmost command that failed.
  const pipeline = removed.status === 0 ? listed.status : removed.status;
  if (pipeline !== 0) {
    return pipeline;
  }

  const emptyDir = path.join(scratch, "empty");
  const initialized = await commands.capture("git", ["init", "-q", emptyDir], { cwd: root, env: scrubbed });
  io.err(initialized.stderr);
  if (initialized.status !== 0) {
    return initialized.status;
  }
  const validate = await commands.capture(path.join(root, "rhino"), ["env", "validate"], {
    cwd: root,
    env: { ...scrubbed, GIT_DIR: path.join(emptyDir, ".git"), GIT_INDEX_FILE: copyPath, GIT_WORK_TREE: root },
  });
  const report = stripTrailingNewlines(validate.stdout + validate.stderr);
  io.out(`${report}\n`);
  if (validate.status !== 0) {
    return validate.status;
  }
  // A pass that judged nothing is no pass while the index tracks files.
  const judged = /checked [1-9][0-9]* /u.test(report);
  if (trackedAny && !judged) {
    io.err("[tracked-paths] the guard judged no file of a non-empty index\n");
    return EXIT_FAILURE;
  }
  return 0;
}

/**
 * The scratch directory's parent: TMPDIR when it is set and not empty, otherwise /tmp.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
function scratchParent(env) {
  return env.TMPDIR === undefined || env.TMPDIR === "" ? "/tmp" : env.TMPDIR;
}

/**
 * Refuses a forbidden path anywhere in the Git index. A pull-request checkout stages nothing, so the guard judges a
 * copy of the whole index beside an empty Git directory, where every path is new. Only names are judged.
 * @param {{ root: string, env?: NodeJS.ProcessEnv, io?: typeof stdio, commands?: Commands }} options
 * @returns {Promise<number>}
 */
export async function runTrackedPathGuard({ root, env = process.env, io = stdio, commands = DEFAULT_COMMANDS }) {
  // The index path and the tracked list are read before the Git variables are cleared, because a hook names the
  // index it is committing.
  const indexed = await commands.capture("git", ["rev-parse", "--git-path", "index"], { cwd: root, env });
  io.err(indexed.stderr);
  if (indexed.status !== 0) {
    return indexed.status;
  }
  const tracked = await commands.capture("git", ["ls-files"], { cwd: root, env });
  io.err(tracked.stderr);
  if (tracked.status !== 0) {
    return tracked.status;
  }
  let scratch;
  try {
    scratch = fs.mkdtempSync(path.join(scratchParent(env), "tracked-paths."));
  } catch {
    io.err("check-tracked-paths.mjs: cannot create a scratch directory\n");
    return EXIT_FAILURE;
  }
  const cleanup = () => {
    fs.rmSync(scratch, { force: true, recursive: true });
  };
  const handlers = SIGNALS.map((signal) => ({ handler: signalHandler(signal, cleanup), signal }));
  for (const { handler, signal } of handlers) {
    process.on(signal, handler);
  }
  try {
    return await guard({
      commands,
      env,
      indexPath: stripTrailingNewlines(indexed.stdout),
      io,
      root,
      scratch,
      trackedAny: stripTrailingNewlines(tracked.stdout) !== "",
    });
  } finally {
    for (const { handler, signal } of handlers) {
      process.removeListener(signal, handler);
    }
    cleanup();
  }
}
