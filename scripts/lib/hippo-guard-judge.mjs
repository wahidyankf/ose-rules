// The per-program judgement of the HIPPO guard: the verbs of each package manager, build tool, and language command
// that run compute outside a boundary, and the metadata spellings that stay unguarded. Each rule is the shell
// guard's case arm, with its refusal text.
import { NPM_BOUNDARY_VERBS, PNPM_DENIED_VERBS, PNPM_READ_VERBS, YARN_HINT } from "./hippo-guard-rules.mjs";
import { npmCommand, pnpmExecAdmitted, pnpmVerbIndex, unadmittedTool } from "./hippo-guard-tools.mjs";
import { stripQuotes } from "./hippo-guard-text.mjs";

/** The words that come before a npm exec's own arguments: the program and the verb. */
const VERB_WORDS = 2;
/** The words a go -C flag takes with its value: the flag and the value after it. */
const VALUE_WORD_WIDTH = 2;
const NX_VERBS = new Set(["run", "run-many", "affected", "build", "test", "lint", "watch", "release", "e2e"]);
const DOTNET_VERBS = new Set(["build", "publish", "test", "run", "restore", "format", "watch", "msbuild", "pack"]);
const CARGO_VERBS = new Set([
  "build",
  "test",
  "run",
  "check",
  "clippy",
  "bench",
  "doc",
  "install",
  "xtask",
  "fmt",
  "nextest",
]);
const MIX_VERBS = new Set([
  "deps.get",
  "deps.compile",
  "compile",
  "test",
  "run",
  "release",
  "phx.server",
  "dialyzer",
  "credo",
  "format",
]);
const GO_VERBS = new Set(["build", "test", "vet", "run", "install", "generate", "get", "fix"]);
const GO_MOD_VERBS = new Set(["download", "tidy", "vendor", "verify"]);
const GO_WORK_VERBS = new Set(["sync", "vendor"]);
const YARN_SCRIPTS = new Set(["test", "test:quick", "test:behaviour:coverage", "test:integration", "test:e2e", "lint"]);

/**
 * A refusal: the command the guard names and the correction it gives.
 * @typedef {{ what: string, hint: string }} Refusal
 */

/**
 * @param {string} what
 * @param {string} [hint]
 * @returns {Refusal}
 */
export function denied(what, hint = "") {
  return { hint, what };
}

/**
 * @param {string} second
 * @param {string[]} words
 * @returns {Refusal | null}
 */
function judgeNpm(second, words) {
  const verb = npmCommand(second);
  if (verb === "exec") {
    return unadmittedTool(words.slice(VERB_WORDS), "--no", true) ? null : denied(`'npm ${second}'`);
  }
  return NPM_BOUNDARY_VERBS.has(verb) ? denied(`'npm ${second}'`) : null;
}

/**
 * @param {string} first
 * @param {string} second
 * @param {string[]} words
 * @returns {Refusal | null}
 */
function judgeYarn(first, second, words) {
  if (second === "test") {
    return null;
  }
  if (second === "run") {
    const script = stripQuotes(words[2] ?? "");
    return YARN_SCRIPTS.has(script) ? null : denied(`'${first} run ${script}'`, YARN_HINT);
  }
  return denied(`'${first}${second === "" ? "" : ` ${second}`}'`);
}

/**
 * @param {string} first
 * @param {string[]} words
 * @returns {Refusal | null}
 */
function judgePnpm(first, words) {
  const index = pnpmVerbIndex(words);
  if (index === undefined) {
    return null;
  }
  const verb = String(words[index]);
  if (verb === "exec") {
    return pnpmExecAdmitted(words.slice(index + 1)) ? null : denied(`'${first} exec'`);
  }
  if (PNPM_DENIED_VERBS.has(verb)) {
    return denied(`'${first} ${verb}'`);
  }
  if (PNPM_READ_VERBS.has(verb) || pnpmExecAdmitted(words.slice(index))) {
    return null;
  }
  return denied(
    `'${first} ${verb}', a binary rather than a pnpm command`,
    `Use '${first} run ${verb}' for a package script, or '${first} exec ${verb}' for an admitted tool.`
  );
}

/**
 * @param {string[]} words
 * @returns {Refusal | null}
 */
function judgeGo(words) {
  let index = 1;
  while (index < words.length) {
    const word = stripQuotes(String(words[index]));
    if (word === "-C") {
      index += VALUE_WORD_WIDTH;
    } else if (word.startsWith("-C")) {
      index += 1;
    } else {
      break;
    }
  }
  const verb = stripQuotes(words[index] ?? "");
  const argument = stripQuotes(words[index + 1] ?? "");
  if (GO_VERBS.has(verb)) {
    return denied(`'go ${verb}'`);
  }
  if (verb === "tool") {
    return argument === "" ? null : denied("'go tool'");
  }
  if (verb === "mod") {
    return GO_MOD_VERBS.has(argument) ? denied(`'go mod ${argument}'`) : null;
  }
  if (verb === "work") {
    return GO_WORK_VERBS.has(argument) ? denied(`'go work ${argument}'`) : null;
  }
  return null;
}

/**
 * Judges a program by its first word and the word after it, the way the shell guard's case arms did.
 * @param {string} first - the program, with its path and quotes removed
 * @param {string} second - the word after it, with quotes removed
 * @param {string[]} words - every word of the command, as read
 * @returns {Refusal | null}
 */
export function judgeProgram(first, second, words) {
  if (first === "npm") {
    return judgeNpm(second, words);
  }
  if (first === "pnpx" || first === "pnx") {
    return denied(`'${first}'`);
  }
  if (first === "yarn" || first === "yarnpkg") {
    return judgeYarn(first, second, words);
  }
  if (first === "npx") {
    return unadmittedTool(words.slice(1), "--no-install", false) ? null : denied("'npx'");
  }
  if (first === "pn" || first === "pnpm") {
    return judgePnpm(first, words);
  }
  if (first === "nx" && NX_VERBS.has(second)) {
    return denied(`'nx ${second}'`);
  }
  if (first === "dotnet" && DOTNET_VERBS.has(second)) {
    return denied(`'dotnet ${second}'`);
  }
  if (first === "cargo" && CARGO_VERBS.has(second)) {
    return denied(`'cargo ${second}'`);
  }
  if (first === "mix" && (MIX_VERBS.has(second) || second.startsWith("ecto."))) {
    return denied(`'mix ${second}'`);
  }
  if (first === "go") {
    return judgeGo(words);
  }
  return null;
}
