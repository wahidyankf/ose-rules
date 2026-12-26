import path from "node:path";
import {
  captureSync,
  envWithout,
  GIT_SELECTOR_VARIABLES,
  inheritSync,
  stdio,
  stripTrailingNewlines,
} from "./process.mjs";

const EXIT_USAGE = 2;

/**
 * The commands a run uses. A test replaces them to reach the failure paths a healthy repository never hits.
 * @typedef {{ captureSync: typeof captureSync, inheritSync: typeof inheritSync }} Commands
 */

/** @type {Commands} */
const DEFAULT_COMMANDS = { captureSync, inheritSync };

/**
 * Runs the complete local gate over the change since origin/main. Git's selector variables are cleared first, so
 * every Git call reads this checkout, and the gate's own exit status is the result.
 * @param {{ root: string, env?: NodeJS.ProcessEnv, io?: typeof stdio, commands?: Commands }} options
 * @returns {number}
 */
export function runCompleteGate({ root, env = process.env, io = stdio, commands = DEFAULT_COMMANDS }) {
  const scrubbed = envWithout(env, GIT_SELECTOR_VARIABLES);
  const base = commands.captureSync("git", ["merge-base", "origin/main", "HEAD"], { cwd: root, env: scrubbed });
  io.err(base.stderr);
  if (base.status !== 0) {
    return base.status;
  }
  const head = commands.captureSync("git", ["rev-parse", "HEAD"], { cwd: root, env: scrubbed });
  io.err(head.stderr);
  if (head.status !== 0) {
    return head.status;
  }
  const baseSha = stripTrailingNewlines(base.stdout);
  const headSha = stripTrailingNewlines(head.stdout);
  if (baseSha === headSha) {
    io.err("check-complete.mjs: no commit since origin/main to gate; commit the change first\n");
    return EXIT_USAGE;
  }
  return commands.inheritSync(
    path.join(root, "rhino"),
    ["gate", "run", "--surface", "pull-request", "--base", baseSha, "--head", headSha],
    { cwd: root, env: scrubbed }
  );
}
