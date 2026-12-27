// Generates this machine's agent adapters. Git hooks, the npm prepare step, and harness session starts run the entry
// scripts/generate-local-adapters.mjs, so this never fails and never stalls its caller: it waits `bound` seconds for
// HIPPO admission and generation together, and on any failure prints one warning to stderr and exits 0. Generation
// writes files, so it takes the standard HIPPO tier. A run leads its own process group, so a stop reaches every
// process of it: TERM first, then a grace period, and nothing is killed outright.
import { spawn } from "node:child_process";
import { GIT_SELECTOR_VARIABLES, envWithout, stdio } from "./process.mjs";

const EXIT_OK = 0;
const DEFAULT_BOUND_SECONDS = 60;
const DEFAULT_GRACE_SECONDS = 15;
const MS_PER_SECOND = 1000;
const NOT_STARTED = 127;
const SIGNALED = 1;
const TIMED_OUT = null;
const SUCCEEDED = "";
const GENERATE = ["./rhino", "harness", "adapters", "generate", "--local"];
const BOUNDED = ["./hippo", "run", "--class", "ephemeral", "--resource-tier", "standard", "--disk-path", ".", "--"];
const MANUAL = [...BOUNDED, ...GENERATE].join(" ");
/** @type {NodeJS.Signals[]} */
const SIGNALS = ["SIGHUP", "SIGINT", "SIGTERM"];
const INTERRUPTED = "interrupted";
const GENERATION_FAILED = "generation failed";

/**
 * One generation run, from its spawn to its end.
 * @typedef {{ child: import("node:child_process").ChildProcess, ended: Promise<number> }} Run
 */

/**
 * Prints the one warning a run that did not generate leaves behind, with the command that does it by hand.
 * @param {typeof stdio} io
 * @param {string} reason
 */
function warn(io, reason) {
  io.err(`warning: local agent adapters were not generated (${reason}); run: ${MANUAL}\n`);
}

/**
 * Starts one run in its own process group, with standard streams on /dev/null.
 * @param {readonly string[]} command
 * @param {string} cwd
 * @param {NodeJS.ProcessEnv} env
 * @returns {Run}
 */
function startRun(command, cwd, env) {
  const [program = "", ...args] = command;
  const child = spawn(program, args, { cwd, detached: true, env, stdio: "ignore" });
  /** @type {Promise<number>} */
  const ended = new Promise((resolve) => {
    child.on("error", () => {
      resolve(NOT_STARTED);
    });
    // A run that a signal ended has no code, and that is a failure too.
    child.on("exit", (code) => {
      resolve(code ?? SIGNALED);
    });
  });
  return { child, ended };
}

/**
 * Waits for a run to end, at most the given seconds. Resolves to its status, or to TIMED_OUT while it is still running.
 * The deadline timer is cleared once the wait ends, so it holds the caller only while the wait lasts.
 * @param {Run} run
 * @param {number} seconds
 * @returns {Promise<number | null>}
 */
async function waitFor(run, seconds) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  /** @type {Promise<number | null>} */
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve(TIMED_OUT);
    }, seconds * MS_PER_SECOND);
  });
  try {
    return await Promise.race([run.ended, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Stops a run the clean way: TERM to its process group, then a grace period for it to release. A run slower than the
 * grace period finishes stopping on its own, so nothing is killed outright.
 * @param {Run} run
 * @param {number} grace
 * @returns {Promise<void>}
 */
export async function stopRun(run, grace) {
  try {
    // A run without a process id gives NaN here, and the kill throws, so it signals nothing.
    process.kill(-Number(run.child.pid), "SIGTERM");
  } catch {
    // The group has already ended, so there is nothing left to stop.
  }
  await waitFor(run, grace);
}

/**
 * Waits for one run within the bound. A run that is still going at the bound is stopped and reported.
 * @param {Run} run
 * @param {number} bound
 * @param {number} grace
 * @returns {Promise<string>} the reason the run did not generate, or "" when it did
 */
async function generateWithinBound(run, bound, grace) {
  const status = await waitFor(run, bound);
  if (status === TIMED_OUT) {
    await stopRun(run, grace);
    return `gave up after ${bound}s`;
  }
  return status === EXIT_OK ? SUCCEEDED : GENERATION_FAILED;
}

/**
 * Generates this machine's adapters for a checkout, within a bound, and reports any failure as one warning. It always
 * returns 0.
 * @param {{ root: string, env?: NodeJS.ProcessEnv, io?: typeof stdio, bound?: number, grace?: number }} options
 * @returns {Promise<number>}
 */
export async function runGenerateLocalAdapters({
  root,
  env = process.env,
  io = stdio,
  bound = DEFAULT_BOUND_SECONDS,
  grace = DEFAULT_GRACE_SECONDS,
}) {
  // CI runs no harness, so it needs no adapters.
  if ((env.CI ?? "") !== "") {
    return EXIT_OK;
  }
  // Git hooks export selectors that would point Git queries away from this checkout.
  const childEnv = envWithout(env, GIT_SELECTOR_VARIABLES);
  // A caller already inside a HIPPO boundary holds the one this run needs; a second would stall.
  const command = (env.HIPPO_SESSION ?? "") === "" ? [...BOUNDED, ...GENERATE] : GENERATE;
  const run = startRun(command, root, childEnv);
  /** @type {Array<[NodeJS.Signals, () => void]>} */
  const listeners = [];
  /** @type {Promise<string>} */
  const interrupted = new Promise((resolve) => {
    for (const signal of SIGNALS) {
      const listener = () => {
        resolve(INTERRUPTED);
      };
      listeners.push([signal, listener]);
      process.on(signal, listener);
    }
  });
  const outcome = await Promise.race([generateWithinBound(run, bound, grace), interrupted]);
  for (const [signal, listener] of listeners) {
    process.off(signal, listener);
  }
  if (outcome === INTERRUPTED) {
    await stopRun(run, grace);
    warn(io, INTERRUPTED);
  } else if (outcome !== SUCCEEDED) {
    warn(io, outcome);
  }
  run.child.unref();
  return EXIT_OK;
}
