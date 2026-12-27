import { readFileSync } from "node:fs";
import path from "node:path";
import { stdio } from "./process.mjs";

const MODULE = "repo-governance/development/workflow/resource-aware-development/004-remote-dispatch.md";
const ENTRYPOINT = "repo-governance/development/workflow/resource-aware-development.md";
const MAP = "repo-governance/development/workflow/resource-aware-development/README.md";
const RETIRED = "REMOTE_DISPATCH_HOME";
// Phrases the module must state. Each is short, so a line break inside one still matches once whitespace collapses.
const PHRASES = [
  "context list",
  "`machines`",
  "context: none",
  "machines: none",
  "invalid",
  "command is unavailable",
  "must not happen",
  "recorded",
  "refusal",
  "Never dispatch to",
  "non-normal",
  "read normal",
  "HIPPO boundary",
  "placed on the target host",
  "before remote work",
  "delete it last",
  "max-worktree",
  "never suffices",
  "no-secrets-in-tracked-files.md",
  "no-machine-specific-values.md",
  "public-outbound-safety.md",
];

/**
 * Reads a rule file as text.
 * @param {string} root
 * @param {string} rel
 * @returns {string | undefined} the text, or undefined when the file cannot be read
 */
function readText(root, rel) {
  try {
    return readFileSync(path.join(root, rel), "utf8");
  } catch {
    // A file that cannot be read has no text; the caller reads it as missing.
  }
}

/**
 * Collapses every run of whitespace to one space, which is how the check reads a file's text.
 * @param {string} text
 * @returns {string}
 */
function collapse(text) {
  return text.replaceAll(/[ \t\n\v\f\r]+/gu, " ");
}

/**
 * Finds the first unmet obligation of the remote-dispatch contract.
 * @param {string} root
 * @returns {string | undefined} the reason, or undefined when every obligation is met
 */
export function contractProblem(root) {
  const moduleText = readText(root, MODULE);
  if (moduleText === undefined) {
    return "remote-dispatch module is missing or unreadable";
  }
  const entrypointText = readText(root, ENTRYPOINT);
  if (entrypointText === undefined) {
    return `${ENTRYPOINT} is missing or unreadable`;
  }
  if (moduleText.includes(RETIRED) || entrypointText.includes(RETIRED)) {
    return `the retired ${RETIRED} binding is named`;
  }
  const moduleBody = collapse(moduleText);
  for (const phrase of PHRASES) {
    if (!moduleBody.includes(phrase)) {
      return `${MODULE} does not state \`${phrase}\``;
    }
  }
  const entrypointBody = collapse(entrypointText);
  if (!entrypointBody.includes("004-remote-dispatch.md")) {
    return `${ENTRYPOINT} does not state \`004-remote-dispatch.md\``;
  }
  if (!entrypointBody.includes("single guard sits on the target host")) {
    return `${ENTRYPOINT} does not state \`single guard sits on the target host\``;
  }
  const mapText = readText(root, MAP);
  if (mapText === undefined) {
    return `${MAP} is missing or unreadable`;
  }
  if (!collapse(mapText).includes("004-remote-dispatch.md")) {
    return `${MAP} does not state \`004-remote-dispatch.md\``;
  }
}

/**
 * Runs the remote-dispatch contract check over a repository root and reports the result.
 * @param {{ root: string, io?: typeof stdio }} options
 * @returns {number}
 */
export function runRemoteDispatchCheck({ root, io = stdio }) {
  const problem = contractProblem(root);
  if (problem !== undefined) {
    io.err(`FAIL: ${problem}\n`);
    return 1;
  }
  io.out("Remote-dispatch refusal contract: PASS\n");
  return 0;
}
