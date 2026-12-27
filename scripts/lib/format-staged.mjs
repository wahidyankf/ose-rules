import { lstatSync } from "node:fs";
import { inheritSync } from "./process.mjs";

// The types the formatter rewrites. Other paths are left to the gate that owns them.
const FORMATTED = [".md", ".json", ".yml", ".yaml", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx"];

/**
 * Formats the selected paths the gate named. A path that was deleted has no bytes to format, so it is skipped rather
 * than turned into a false failure. The first formatter failure stops the run with its status.
 * @param {{ files: readonly string[], env?: NodeJS.ProcessEnv, run?: typeof inheritSync }} options
 * @returns {number}
 */
export function runFormatStaged({ files, env = process.env, run = inheritSync }) {
  for (const file of files) {
    // A symbolic link counts as present even when its target is missing.
    if (lstatSync(file, { throwIfNoEntry: false }) === undefined) {
      continue;
    }
    if (!FORMATTED.some((extension) => file.endsWith(extension))) {
      continue;
    }
    const status = run("oxfmt", ["--write", "--no-error-on-unmatched-pattern", file], { env });
    if (status !== 0) {
      return status;
    }
  }
  return 0;
}
