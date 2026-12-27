// Shared primitives of the public-safety scan: the refusal, the child runs, the interrupt watch, and the read checks.
import { spawn } from "node:child_process";
import { accessSync, constants as fsConstants } from "node:fs";
import { constants as osConstants } from "node:os";
import path from "node:path";

/** The prefix every line the scan writes to standard error carries. */
export const SCAN_PREFIX = "[public-safety]";
const EXIT_NOT_EXECUTABLE = 126;
const EXIT_NOT_FOUND = 127;
const SIGNAL_EXIT_BASE = 128;
const UTF8 = new TextDecoder("utf-8", { fatal: true });
/** @type {readonly NodeJS.Signals[]} */
const WATCHED_SIGNALS = ["SIGINT", "SIGTERM"];

/** A refusal. The message names what could not be trusted and never a value. */
export class ScanError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "ScanError";
  }
}

/**
 * Refuses the scan: the caller reports the message as a scan error and exits with status 2.
 * @param {string} message
 * @returns {never}
 */
export function scanError(message) {
  throw new ScanError(message);
}

/**
 * A reader stands between a loop and the list it walks. Production passes every item through; a test passes a reader
 * that yields fewer, to reach the refusal a short list causes.
 * @typedef {<T>(items: readonly T[]) => readonly T[]} Reader
 */

/**
 * Where a scan writes its output: the verdict and the findings to standard output, the refusals to standard error.
 * @typedef {{ out: (bytes: Buffer) => void, err: (text: string) => void }} Sinks
 */

/**
 * The state one scan shares with its children: where it runs, its environment, its sinks, the interrupt flag, the named
 * readers, and the hooks a test uses to reach a failure the healthy path never hits.
 * @typedef {{
 *   cwd: string,
 *   env: NodeJS.ProcessEnv,
 *   hooks: { afterWorkDir?: (dir: string) => void },
 *   interrupt: { signal: string | undefined },
 *   readers: Partial<Record<string, Reader>>,
 *   sinks: Sinks,
 * }} Scope
 */

/**
 * The status and bytes of a program that ran to its end.
 * @typedef {{ status: number, stdout: Buffer, stderr: Buffer }} Reply
 */

/** @type {Reader} */
const identity = (items) => items;

/** @type {Sinks} */
const PROCESS_SINKS = {
  err: (text) => {
    process.stderr.write(text);
  },
  out: (bytes) => {
    process.stdout.write(bytes);
  },
};

/**
 * Builds the scope a scan runs in.
 * @param {{ cwd: string, env: NodeJS.ProcessEnv, hooks?: Scope["hooks"], readers?: Partial<Record<string, Reader>>, sinks?: Sinks }} options
 * @returns {Scope}
 */
export function newScope(options) {
  return {
    cwd: options.cwd,
    env: options.env,
    hooks: options.hooks ?? {},
    interrupt: { signal: undefined },
    readers: options.readers ?? {},
    sinks: options.sinks ?? PROCESS_SINKS,
  };
}

/**
 * Runs a body while an interrupt is watched: a signal marks the scope, and the scan refuses at its next step, as a
 * shell trap does after the foreground command returns.
 * @template T the body's result type
 * @param {Scope} scope
 * @param {() => Promise<T>} body
 * @returns {Promise<T>}
 */
export async function withInterruptWatch(scope, body) {
  /** @type {[NodeJS.Signals, () => void][]} */
  const handlers = [];
  for (const name of WATCHED_SIGNALS) {
    handlers.push([
      name,
      () => {
        scope.interrupt.signal ??= name;
      },
    ]);
  }
  for (const [name, handler] of handlers) {
    process.on(name, handler);
  }
  try {
    return await body();
  } finally {
    for (const [name, handler] of handlers) {
      process.off(name, handler);
    }
  }
}

/**
 * Refuses the scan when an interrupt arrived.
 * @param {Scope} scope
 */
export function refuseIfInterrupted(scope) {
  if (scope.interrupt.signal !== undefined) {
    scanError("interrupted before the scan completed");
  }
}

/**
 * The status a program that could not start reports: 127 when it was not found, 126 when it was not executable.
 * @param {NodeJS.ErrnoException} error
 * @returns {number}
 */
function startStatus(error) {
  return error.code === "ENOENT" ? EXIT_NOT_FOUND : EXIT_NOT_EXECUTABLE;
}

/**
 * The status a shell reports for a child: a signal reads as 128 plus its number.
 * @param {number | null} status
 * @param {NodeJS.Signals | null} signal
 * @returns {number}
 */
export function exitStatus(status, signal) {
  if (status !== null) {
    return status;
  }
  return SIGNAL_EXIT_BASE + (signal === null ? 0 : osConstants.signals[signal]);
}

/**
 * The message a shell prints for a program that could not start.
 * @param {string} command
 * @param {NodeJS.ErrnoException} error
 * @returns {string}
 */
function startNotice(command, error) {
  return error.code === "ENOENT" ? `${command}: command not found\n` : `${command}: ${error.message}\n`;
}

/**
 * The bytes of a chunk a child wrote. A stream with no encoding emits Buffers; a string is encoded as UTF-8.
 * @param {unknown} chunk
 * @returns {Buffer}
 */
export function bufferOf(chunk) {
  return Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
}

/**
 * Spawns a program and resolves with its status and bytes once it has ended.
 * @param {string} command
 * @param {readonly string[]} args
 * @param {{ cwd: string, env: NodeJS.ProcessEnv, input: Buffer }} options
 * @returns {Promise<Reply>}
 */
function collect(command, args, options) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] });
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    child.stdout.on("data", (chunk) => out.push(bufferOf(chunk)));
    child.stderr.on("data", (chunk) => err.push(bufferOf(chunk)));
    child.on("error", (failure) => {
      err.push(Buffer.from(startNotice(command, failure)));
      resolve({ status: startStatus(failure), stderr: Buffer.concat(err), stdout: Buffer.concat(out) });
    });
    child.on("close", (status, signal) => {
      resolve({ status: exitStatus(status, signal), stderr: Buffer.concat(err), stdout: Buffer.concat(out) });
    });
    // A child that exits before it reads its input closes standard input with an error; its status decides.
    child.stdin.on("error", () => {
      // Nothing to do: the status that follows is the outcome.
    });
    child.stdin.end(options.input);
  });
}

/**
 * Runs a program with no shell and collects its status and bytes. The program's standard input is the given bytes.
 * @param {Scope} scope
 * @param {string} command
 * @param {readonly string[]} args
 * @param {{ input?: Buffer, cwd?: string }} [options]
 * @returns {Promise<Reply>}
 */
export async function run(scope, command, args, options = {}) {
  const reply = await collect(command, args, {
    cwd: options.cwd ?? scope.cwd,
    env: scope.env,
    input: options.input ?? Buffer.alloc(0),
  });
  refuseIfInterrupted(scope);
  return reply;
}

/**
 * Tells whether a path is an executable file.
 * @param {string} file
 * @returns {boolean}
 */
function isExecutableFile(file) {
  try {
    accessSync(file, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Tells whether a name resolves to an executable on PATH, as the shell's command -v does.
 * @param {string} name
 * @param {NodeJS.ProcessEnv} env
 * @returns {boolean}
 */
export function hasCommand(name, env) {
  return (env.PATH ?? "")
    .split(path.delimiter)
    .some((dir) => isExecutableFile(path.join(dir === "" ? "." : dir, name)));
}

/**
 * Turns a byte string that names a file into the operating-system name a program is given. A name that is not UTF-8
 * cannot be handed to a program, so it refuses the scan rather than naming a different file.
 * @param {string} bytes
 * @returns {string}
 */
export function osName(bytes) {
  try {
    return UTF8.decode(Buffer.from(bytes, "latin1"));
  } catch {
    return scanError("a listed path is not valid UTF-8");
  }
}

/**
 * The items a named loop is allowed to see. The reader is a test seam: it may hide items, and the loop then refuses
 * through assertCount, which is the refusal a list that ends early must cause.
 * @template T the item type
 * @param {Scope} scope
 * @param {string} name
 * @param {readonly T[]} items
 * @returns {readonly T[]}
 */
export function readAll(scope, name, items) {
  const reader = scope.readers[name] ?? identity;
  return reader(items);
}

/**
 * Visits the next item of an iterator, then the one after it.
 * @template T the item type
 * @param {Iterator<T>} iterator
 * @param {(item: T) => Promise<void>} visit
 * @returns {Promise<void>}
 */
async function visitNext(iterator, visit) {
  const step = iterator.next();
  if (step.done === true) {
    return;
  }
  await visit(step.value);
  await visitNext(iterator, visit);
}

/**
 * Visits the items one at a time, each after the one before has finished. A visit that refuses stops the walk.
 * @template T the item type
 * @param {readonly T[]} items
 * @param {(item: T) => Promise<void>} visit
 * @returns {Promise<void>}
 */
export async function eachInTurn(items, visit) {
  await visitNext(items[Symbol.iterator](), visit);
}

/**
 * Refuses unless a loop saw every item its list holds.
 * @param {number} seen
 * @param {number} expected
 * @param {string} message
 */
export function assertCount(seen, expected, message) {
  if (seen !== expected) {
    scanError(message);
  }
}
