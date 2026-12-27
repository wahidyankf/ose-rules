// Runs an entry script of this repository as its own Node process, the way its caller starts it, so a test reaches the
// entry's own lines. Every run is hermetic: Git selector variables and global or system Git configuration are removed,
// CI is set, and HOME and TMPDIR are empty directories the caller creates inside a scratch directory.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

/**
 * Runs a body inside a new scratch directory that holds an empty home and an empty temporary directory. The directory
 * is removed afterwards, even when the body throws.
 * @template T - the value that the body returns
 * @param {(scratch: string) => T} body
 * @returns {T}
 */
export function withScratch(body) {
  const scratch = mkdtempSync(path.join(os.tmpdir(), "entry-run."));
  try {
    mkdirSync(path.join(scratch, "home"));
    mkdirSync(path.join(scratch, "tmp"));
    return body(scratch);
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
}

/**
 * The environment of one hermetic run: the caller's variables without any GIT_ selector, CI set, and HOME and TMPDIR
 * inside the scratch directory. Global and system Git configuration is switched off.
 * @param {string} scratch
 * @param {Record<string, string>} [extra] - variables that replace the defaults
 * @returns {NodeJS.ProcessEnv}
 */
export function hermeticEnv(scratch, extra = {}) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  return {
    ...inherited,
    CI: "true",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    HOME: path.join(scratch, "home"),
    TMPDIR: path.join(scratch, "tmp"),
    ...extra,
  };
}

/**
 * Runs an entry script from the repository root as its own Node process.
 * @param {string} entry - the entry's path relative to the repository root
 * @param {{ env: NodeJS.ProcessEnv, args?: readonly string[], input?: string, stdinFd?: number }} options - stdinFd
 * names an open file descriptor to use as standard input instead of a pipe
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
export function runEntry(entry, { env, args = [], input, stdinFd }) {
  return spawnSync(process.execPath, [path.join(REPO_ROOT, entry), ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env,
    input,
    stdio: [stdinFd ?? "pipe", "pipe", "pipe"],
  });
}
