// Git for test fixtures: each call sees no GIT_ selector from the caller's environment and no global or system
// configuration, so a fixture can only ever touch the repository it names.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";

/**
 * The environment a fixture's Git runs in: every GIT_ variable removed, global and system configuration switched off.
 * @param {Record<string, string>} [extra] - further variables, such as a ceiling directory or a PATH
 * @returns {NodeJS.ProcessEnv}
 */
export function isolatedGitEnv(extra = {}) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  return {
    ...inherited,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_SYSTEM: "/dev/null",
    ...extra,
  };
}

/**
 * Runs Git in an isolated environment and returns its result, without throwing.
 * @param {string[]} args
 * @param {{ cwd?: string, env?: Record<string, string> }} [options]
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
export function runGit(args, options = {}) {
  return spawnSync("git", args, { cwd: options.cwd, encoding: "utf8", env: isolatedGitEnv(options.env) });
}

/**
 * Creates an empty repository with no template hooks. A directory the call creates is removed again when Git fails,
 * so a failed setup leaves nothing behind.
 * @param {string} directory
 * @param {{ bare?: boolean, ceiling?: string, env?: Record<string, string> }} [options]
 * @returns {void}
 */
export function initRepository(directory, options = {}) {
  const created = !existsSync(directory);
  if (created) {
    mkdirSync(directory, { recursive: true });
  }
  const args = ["init", "-q", "--template=", ...(options.bare === true ? ["--bare"] : []), directory];
  /** @type {Record<string, string>} */
  const env = options.ceiling === undefined ? {} : { GIT_CEILING_DIRECTORIES: options.ceiling };
  const result = runGit(args, { env: { ...env, ...options.env } });
  if (result.status !== 0) {
    if (created) {
      rmSync(directory, { force: true, recursive: true });
    }
    throw new Error(`git init failed: ${result.stderr}`);
  }
}
