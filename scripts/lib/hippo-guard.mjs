// The HIPPO guard, a PreToolUse hook. It refuses a compute verb run outside one HIPPO boundary, in a repository that
// ships a pinned ./hippo with its lock. The verdict is a deny payload on standard output, or silence to allow; the
// status is 0 except when the payload cannot be read, which jq's status 5 marked in the shell guard.
import { spawnSync } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { JQ_ERROR_STATUS, PayloadError, alternative, field, joinOutputs, readDocuments } from "./hippo-guard-json.mjs";
import { LAUNCHER_HINT, WRAPPER_HINT, denyPayload } from "./hippo-guard-rules.mjs";
import { denied, judgeProgram } from "./hippo-guard-judge.mjs";
import {
  findExecSafe,
  miseLaunch,
  nohupLaunch,
  stdbufLaunch,
  timeoutLaunch,
  xargsSafe,
} from "./hippo-guard-launchers.mjs";
import {
  ALNUM_CHARS,
  SPACE,
  SPACE_CHARS,
  NOT_SPACE,
  beforeFirstSpace,
  basename,
  captured,
  splitWords,
  stripLeadingSpace,
  stripQuotes,
} from "./hippo-guard-text.mjs";

/** Words that run their own program, and so must be followed by a program rather than an option. */
const WRAPPERS = new Set(["rtk", "sudo", "time", "env", "nice", "command", "exec", "builtin"]);
/** The words that introduce a command, or the prefixes of one. */
const PREFIX = new RegExp(
  `^(` +
    `[A-Za-z_][A-Za-z0-9_]*=${NOT_SPACE}*` +
    `|(${NOT_SPACE}*/)?(rtk|sudo|time|env|nice|command|exec|builtin)` +
    `|if|then|else|elif|do|while|until|!|\\{` +
    `)${SPACE}+`,
  "u"
);
/** A leading literal cd, with the directory it names. */
const LEADING_CD = new RegExp(`^${SPACE}*cd${SPACE}+(/[-/._${ALNUM_CHARS}]+)${SPACE}*&&`, "u");
/** A cd anywhere in the text after the leading one. */
const ANOTHER_CD = new RegExp(`(^|[${SPACE_CHARS};|&()])cd${SPACE}+`, "u");
/** The HIPPO boundary, on one line of the command. */
const BOUNDARY = new RegExp(`(^|[^${ALNUM_CHARS}_-])\\.?/?hippo${SPACE}+run([^${ALNUM_CHARS}_.-]|$)`, "u");
/** Launchers that take the program they run from their options, judged by it. */
const TIMEOUTS = new Set(["timeout", "gtimeout"]);
const STDBUFS = new Set(["stdbuf", "gstdbuf"]);
/** Corepack's subcommands that run a package manager, whose program is judged next. */
const COREPACK_LAUNCHES = new Set(["pnpm", "pn", "pnpx", "pnx", "yarn", "yarnpkg", "npm", "npx"]);
/** Corepack's subcommands that write shims or only print, and so run nothing. */
const COREPACK_HARMLESS = new Set(["enable", "disable", "--version", "--help", "-h", "-V"]);
/** The second words, and third words, of a metadata query that spawns nothing. */
const TRIVIAL = new Set(["--version", "--help", "-h", "-V"]);

const ALLOW = Object.freeze({ status: 0, stderr: "", stdout: "" });

/**
 * The text of a command after its leading prefixes are removed.
 * @typedef {{ seg: string, wrapper: string }} Prefixed
 */

/**
 * Removes the environment assignments, shell keywords, and pass-through launchers in front of a command. A launcher
 * followed by an option is named as the wrapper, because the option hides the program.
 * @param {string} text
 * @returns {Prefixed}
 */
function stripPrefixes(text) {
  let seg = text;
  let wrapper = "";
  for (;;) {
    const match = PREFIX.exec(seg);
    if (match === null) {
      return { seg, wrapper };
    }
    const name = basename(String(match[1]));
    seg = stripLeadingSpace(seg.slice(match[0].length));
    if (WRAPPERS.has(name) && seg.startsWith("-")) {
      wrapper = name;
    }
  }
}

/**
 * A command split into its program and the words after it.
 * @typedef {{ first: string, second: string, secondRaw: string, rest: string, words: string[] }} Command
 */

/**
 * Splits a command into its program, the word after it, and its words.
 * @param {string} seg
 * @returns {Command}
 */
function splitCommand(seg) {
  const firstRaw = beforeFirstSpace(seg);
  const rest = stripLeadingSpace(seg.slice(firstRaw.length));
  const secondRaw = beforeFirstSpace(rest);
  return {
    first: basename(stripQuotes(firstRaw)),
    rest,
    second: stripQuotes(secondRaw),
    secondRaw,
    words: splitWords(seg),
  };
}

/**
 * The launch of a program that the launchers of its own options read.
 * @param {Command} command
 * @returns {{ at?: number, refusal?: string }}
 */
function launcherByName(command) {
  if (command.first === "mise") {
    return miseLaunch(command.words);
  }
  if (command.first === "nohup") {
    return nohupLaunch(command.words);
  }
  if (TIMEOUTS.has(command.first)) {
    return timeoutLaunch(command.words);
  }
  if (STDBUFS.has(command.first)) {
    return stdbufLaunch(command.words);
  }
  return {};
}

/**
 * Which launcher, if any, a command is, and what it runs.
 * @param {Command} command
 * @returns {{ at?: number, refusal?: import("./hippo-guard-judge.mjs").Refusal }}
 */
function launcherOf(command) {
  if (command.first === "corepack") {
    if (COREPACK_LAUNCHES.has(command.second)) {
      return { at: 1 };
    }
    return COREPACK_HARMLESS.has(command.second) ? {} : { refusal: denied(`'corepack ${command.second}'`) };
  }
  const launch = launcherByName(command);
  if (launch.refusal !== undefined) {
    return { refusal: denied(launch.refusal, WRAPPER_HINT) };
  }
  return { at: launch.at };
}

/**
 * Judges one line of the command, which is one command after the shell's own splitting.
 * @param {string} line
 * @returns {import("./hippo-guard-judge.mjs").Refusal | null}
 */
function judgeLine(line) {
  const trimmed = stripLeadingSpace(line);
  if (trimmed === "") {
    return null;
  }
  const prefixed = stripPrefixes(trimmed);
  if (prefixed.wrapper !== "") {
    return denied(`'${prefixed.wrapper}' with an option`, WRAPPER_HINT);
  }
  if (prefixed.seg === "") {
    return null;
  }
  let command = splitCommand(prefixed.seg);
  for (;;) {
    const launch = launcherOf(command);
    if (launch.refusal !== undefined) {
      return launch.refusal;
    }
    if (launch.at === undefined) {
      break;
    }
    const inner = stripPrefixes(command.words.slice(launch.at).join(" "));
    if (inner.wrapper !== "") {
      return denied(`'${inner.wrapper}' with an option`, WRAPPER_HINT);
    }
    command = splitCommand(inner.seg);
  }
  if (command.first === "") {
    return null;
  }
  const { first, second, words } = command;
  if (first === "xargs" && !xargsSafe(words.slice(1))) {
    return denied("'xargs' (its program cannot be classified)", LAUNCHER_HINT);
  }
  if (!findExecSafe(words)) {
    return denied("'find -exec' (its program cannot be classified)", LAUNCHER_HINT);
  }
  const third = stripLeadingSpace(command.rest.slice(command.secondRaw.length));
  if (TRIVIAL.has(second) || TRIVIAL.has(third)) {
    return null;
  }
  return judgeProgram(first, second, words);
}

/**
 * The commands of a line of text, split where a shell starts a new one.
 * @param {string} text
 * @returns {string[]}
 */
function commandsOf(text) {
  return text
    .replaceAll("$(", "\n")
    .replaceAll(/[|;&()\u0060]/gu, "\n")
    .split("\n");
}

/**
 * The top-level directory git reports for a path, or an empty text when git does not show one.
 * @param {string} directory
 * @param {string} cwd
 * @returns {string}
 */
function repositoryRoot(directory, cwd) {
  const result = spawnSync("git", ["-C", directory, "rev-parse", "--show-toplevel"], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.error !== undefined || result.status !== 0) {
    return "";
  }
  return result.stdout.replace(/\n+$/u, "");
}

/**
 * Whether a path is an executable file, as the shell's -x test reads it.
 * @param {string} target
 * @returns {boolean}
 */
function isExecutable(target) {
  try {
    accessSync(target, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a path is a regular file, following links, as the shell's -f test reads it.
 * @param {string} target
 * @returns {boolean}
 */
function isRegularFile(target) {
  try {
    return statSync(target).isFile();
  } catch {
    return false;
  }
}

/**
 * Whether a repository ships the pinned consumer: an executable ./hippo and its ./hippo.lock.
 * @param {string} root
 * @returns {boolean}
 */
function shipsConsumer(root) {
  return root !== "" && isExecutable(`${root}/hippo`) && isRegularFile(`${root}/hippo.lock`);
}

/**
 * The text of every document's output for one payload field, joined the way the shell read it.
 * @param {unknown[]} documents
 * @param {(document: unknown) => unknown} select
 * @returns {string}
 */
function fieldText(documents, select) {
  return captured(joinOutputs(documents.flatMap((document) => alternative(select(document)))));
}

/**
 * Judges one hook payload, as the shell guard did from its start to its last line.
 * @param {string} input - the payload text
 * @param {string} cwd - the directory the hook runs in
 * @returns {{ status: number, stdout: string, stderr: string }}
 */
function judgePayload(input, cwd) {
  const documents = readDocuments(captured(input));
  if (fieldText(documents, (document) => field(document, "tool_name")) !== "Bash") {
    return ALLOW;
  }
  const command = fieldText(documents, (document) => field(field(document, "tool_input"), "command"));
  if (command === "") {
    return ALLOW;
  }
  let workdir = fieldText(documents, (document) => field(field(document, "tool_input"), "workdir"));
  const leading = LEADING_CD.exec(command);
  if (leading !== null && !ANOTHER_CD.test(command.slice(leading[0].length))) {
    // The pattern's directory group is mandatory, so a match always captures it.
    workdir = String(leading[1]);
  }
  if (!shipsConsumer(repositoryRoot(workdir === "" ? "." : workdir, cwd))) {
    return ALLOW;
  }
  if (command.split("\n").some((line) => BOUNDARY.test(line))) {
    return ALLOW;
  }
  for (const line of commandsOf(command)) {
    const refusal = judgeLine(line);
    if (refusal !== null) {
      return { status: 0, stderr: "", stdout: denyPayload(refusal.what, refusal.hint) };
    }
  }
  return ALLOW;
}

/**
 * Runs the guard over one payload. A payload jq could not read exits with jq's status, as the shell guard did.
 * @param {string} input - the payload text
 * @param {string} [cwd] - the directory the hook runs in
 * @returns {{ status: number, stdout: string, stderr: string }}
 */
export function runHippoGuard(input, cwd = process.cwd()) {
  try {
    return judgePayload(input, cwd);
  } catch (error) {
    if (error instanceof PayloadError) {
      return { status: JQ_ERROR_STATUS, stderr: `${error.message}\n`, stdout: "" };
    }
    throw error;
  }
}
