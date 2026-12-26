import { spawn, spawnSync } from "node:child_process";
import { constants } from "node:os";

const EXIT_NOT_EXECUTABLE = 126;
const EXIT_NOT_FOUND = 127;
const SIGNAL_EXIT_BASE = 128;

/** The Git variables that point Git at another checkout; a hook or an outer shell can export them. */
export const GIT_SELECTOR_VARIABLES = Object.freeze([
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
]);

/** The streams a check writes its findings and its pass line to. */
export const stdio = {
  /** @param {string} text */
  err: (text) => {
    process.stderr.write(text);
  },
  /** @param {string} text */
  out: (text) => {
    process.stdout.write(text);
  },
};

/**
 * The status and output of a program that ran to its end.
 * @typedef {{ status: number, stdout: string, stderr: string }} Captured
 */

/**
 * Returns a copy of an environment without the named variables.
 * @param {NodeJS.ProcessEnv} env
 * @param {readonly string[]} names
 * @returns {NodeJS.ProcessEnv}
 */
export function envWithout(env, names) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name)));
}

/**
 * Turns a child's exit into the status a shell reports: a signal reads as 128 plus its number.
 * @param {number | null} status
 * @param {NodeJS.Signals | null} signal
 * @returns {number}
 */
export function exitStatus(status, signal) {
  if (status !== null) {
    return status;
  }
  return SIGNAL_EXIT_BASE + (signal === null ? 0 : constants.signals[signal]);
}

/**
 * Removes the trailing newlines of a text, as a shell command substitution does.
 * @param {string} text
 * @returns {string}
 */
export function stripTrailingNewlines(text) {
  return text.replace(/\n+$/u, "");
}

/**
 * Splits a text into its non-empty lines.
 * @param {string} text
 * @returns {string[]}
 */
export function linesOf(text) {
  return stripTrailingNewlines(text)
    .split("\n")
    .filter((line) => line !== "");
}

/**
 * The status a program that could not start reports: 127 when it was not found, 126 when it was not executable.
 * @param {Error & { code?: string }} error
 * @returns {number}
 */
function startStatus(error) {
  return error.code === "ENOENT" ? EXIT_NOT_FOUND : EXIT_NOT_EXECUTABLE;
}

/**
 * The message a shell prints for a program that could not start.
 * @param {string} command
 * @param {Error & { code?: string }} error
 * @returns {string}
 */
function startFailure(command, error) {
  return error.code === "ENOENT" ? `${command}: command not found\n` : `${command}: ${error.message}\n`;
}

/**
 * Runs a program with no shell and collects its status and output. The program's stderr is kept, so the caller
 * decides where it goes.
 * @param {string} command
 * @param {readonly string[]} args
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, input?: string }} [options]
 * @returns {Promise<Captured>}
 */
export function capture(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: "pipe" });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      resolve({ status: startStatus(error), stderr: stderr + startFailure(command, error), stdout });
    });
    child.on("close", (status, signal) => {
      resolve({ status: exitStatus(status, signal), stderr, stdout });
    });
    // A child that exits before it reads its input closes its stdin with an error. The child's status decides.
    child.stdin.on("error", () => {
      // Nothing to do: the status that follows is the outcome.
    });
    child.stdin.end(options.input ?? "");
  });
}

/**
 * Runs a program with no shell, waits for it, and collects its status and output.
 * @param {string} command
 * @param {readonly string[]} args
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, input?: string }} [options]
 * @returns {Captured}
 */
export function captureSync(command, args, options = {}) {
  const run = spawnSync(command, args, {
    cwd: options.cwd,
    encoding: "utf8",
    env: options.env,
    input: options.input ?? "",
  });
  if (run.error !== undefined) {
    return { status: startStatus(run.error), stderr: startFailure(command, run.error), stdout: "" };
  }
  return { status: exitStatus(run.status, run.signal), stderr: run.stderr, stdout: run.stdout };
}

/**
 * Runs a program with no shell, waits for it, and lets it write straight to this process's streams.
 * @param {string} command
 * @param {readonly string[]} args
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv }} [options]
 * @returns {number} the program's status
 */
export function inheritSync(command, args, options = {}) {
  const run = spawnSync(command, args, { cwd: options.cwd, env: options.env, stdio: "inherit" });
  if (run.error !== undefined) {
    stdio.err(startFailure(command, run.error));
    return startStatus(run.error);
  }
  return exitStatus(run.status, run.signal);
}
