// The launchers of the HIPPO guard. A launcher runs another program, so the guard judges the program it runs and
// refuses an option whose value could hide that program. Each helper names the shell function it replaces.
import { ADMITTED_TOOLS, MISE_HARMLESS_SUBCOMMANDS, MISE_REFUSED_SUBCOMMANDS } from "./hippo-guard-rules.mjs";
import { npmCommand, pnpmExecAdmitted, unadmittedTool } from "./hippo-guard-tools.mjs";
import { basename, stripQuotes } from "./hippo-guard-text.mjs";

const XARGS_FLAGS = new Set([
  "--null",
  "--no-run-if-empty",
  "--verbose",
  "--interactive",
  "--exit",
  "--show-limits",
  "--help",
  "--version",
  "--open-tty",
]);
const XARGS_LINE_FLAGS = new Set(["--eof", "--max-lines"]);
const XARGS_VALUE_FLAGS = new Set([
  "--arg-file",
  "--delimiter",
  "--max-args",
  "--max-procs",
  "--max-chars",
  "--process-slot-var",
]);
const XARGS_ATTACHED_FLAGS = [
  "--arg-file=",
  "--delimiter=",
  "--max-args=",
  "--max-procs=",
  "--max-chars=",
  "--process-slot-var=",
];
const XARGS_SINGLE_LETTERS = new Set(["0", "p", "r", "t", "x"]);
const XARGS_BREAK_LETTERS = new Set(["e", "l"]);
const XARGS_VALUE_LETTERS = new Set(["a", "d", "E", "L", "n", "P", "s"]);
const FIND_EXEC_ACTIONS = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
/** The words a flag takes with its value: the flag and the value after it. */
const FLAG_WITH_VALUE_WIDTH = 2;
/** The words that come before the arguments of a command the guard judges: the launcher and its verb. */
const ARGS_AFTER_VERB = 2;
/** The index of a nohup command's program when it is named after --. */
const NOHUP_PROGRAM_INDEX = 2;
const MISE_GLOBAL_VALUE_FLAGS = new Set(["-C", "--cd", "-E", "--env", "-j", "--jobs", "--log-level"]);
const MISE_GLOBAL_FLAGS = new Set([
  "-q",
  "--quiet",
  "-v",
  "-vv",
  "-vvv",
  "--verbose",
  "-y",
  "--yes",
  "--locked",
  "--silent",
  "--no-config",
  "--no-env",
  "--no-hooks",
  "--raw",
]);
const MISE_GLOBAL_ATTACHED = ["-C", "-E", "-j", "--cd=", "--env=", "--jobs=", "--log-level="];
const MISE_GLOBAL_VERSION_FLAGS = new Set(["-V", "--version"]);
const MISE_GLOBAL_HELP_FLAGS = new Set(["-h", "--help"]);
const MISE_EXEC_SUBCOMMANDS = new Set(["exec", "x"]);
const MISE_SUB_VALUE_FLAGS = new Set([
  "-C",
  "--cd",
  "-E",
  "--env",
  "-j",
  "--jobs",
  "--log-level",
  "--allow-env",
  "--allow-net",
  "--allow-read",
  "--allow-write",
  "--secrets",
]);
const MISE_SUB_FLAGS = new Set([
  "-q",
  "--quiet",
  "-v",
  "-vv",
  "-vvv",
  "--verbose",
  "-y",
  "--yes",
  "--locked",
  "--silent",
  "--deny-all",
  "--deny-env",
  "--deny-net",
  "--deny-read",
  "--deny-write",
  "--fresh-env",
  "--no-deps",
  "--raw",
  "--secrets-all",
]);
const MISE_SUB_ATTACHED = [
  "-C",
  "-E",
  "-j",
  "--cd=",
  "--env=",
  "--jobs=",
  "--log-level=",
  "--allow-env=",
  "--allow-net=",
  "--allow-read=",
  "--allow-write=",
  "--secrets=",
];
const NOHUP_HARMLESS = new Set(["", "--help", "--version"]);
const TIMEOUT_HARMLESS = new Set(["--help", "--version"]);
const TIMEOUT_VALUE_FLAGS = new Set(["-s", "--signal", "-k", "--kill-after"]);
const TIMEOUT_FLAGS = new Set(["-f", "--foreground", "-p", "--preserve-status", "-v", "--verbose"]);
const TIMEOUT_ATTACHED = ["-s", "-k", "--signal=", "--kill-after="];
const STDBUF_VALUE_FLAGS = new Set(["-i", "-o", "-e", "--input", "--output", "--error"]);
const STDBUF_ATTACHED = ["-i", "-o", "-e", "--input=", "--output=", "--error="];

/**
 * Whether a word is one of the attached forms: a flag followed by at least one more character, or the prefix of a
 * long option with a value after its equals sign.
 * @param {string} word
 * @param {readonly string[]} prefixes
 * @returns {boolean}
 */
function attached(word, prefixes) {
  return prefixes.some((prefix) =>
    prefix.endsWith("=") ? word.startsWith(prefix) : word.length > prefix.length && word.startsWith(prefix)
  );
}

/**
 * Whether a short option that takes its value attached or in the next word, or lists letters, is one the guard knows.
 * @param {string} word - a word that starts with a dash and has more characters
 * @returns {number} how many more words the option takes, or -1 when the option is unknown
 */
function xargsShortOption(word) {
  const letters = word.slice(1);
  for (let position = 0; position < letters.length; position += 1) {
    const letter = letters.charAt(position);
    if (XARGS_SINGLE_LETTERS.has(letter)) {
      continue;
    }
    if (XARGS_BREAK_LETTERS.has(letter)) {
      return 0;
    }
    if (XARGS_VALUE_LETTERS.has(letter)) {
      return position === letters.length - 1 ? 1 : 0;
    }
    return -1;
  }
  return 0;
}

/**
 * Whether the program a launcher runs is one the guard admits without a boundary.
 * @param {readonly string[]} argv - the program and its words
 * @returns {boolean}
 */
export function launchedSafe(argv) {
  const program = argv[0] ?? "";
  if (program === "echo" || ADMITTED_TOOLS.has(program)) {
    return true;
  }
  if (program === "npx") {
    return unadmittedTool(argv.slice(1), "--no-install", false);
  }
  if (program === "npm") {
    return npmCommand(argv[1] ?? "") === "exec" && unadmittedTool(argv.slice(ARGS_AFTER_VERB), "--no", true);
  }
  if (program === "pnpm") {
    return argv[1] === "exec" && pnpmExecAdmitted(argv.slice(ARGS_AFTER_VERB));
  }
  return false;
}

/**
 * Whether the program xargs runs is admitted. xargs appends the words it reads from stdin, so only its fixed words
 * decide, and an option the guard does not know may hide the program, so it is refused.
 * @param {readonly string[]} words - the words after xargs
 * @returns {boolean}
 */
export function xargsSafe(words) {
  let index = 0;
  while (index < words.length) {
    const word = String(words[index]);
    if (word === "--") {
      index += 1;
      break;
    }
    if (word.startsWith("--replace")) {
      return false;
    }
    if (XARGS_FLAGS.has(word)) {
      index += 1;
    } else if (XARGS_LINE_FLAGS.has(word) || word.startsWith("--eof=") || word.startsWith("--max-lines=")) {
      index += 1;
    } else if (XARGS_VALUE_FLAGS.has(word)) {
      index += FLAG_WITH_VALUE_WIDTH;
    } else if (attached(word, XARGS_ATTACHED_FLAGS)) {
      index += 1;
    } else if (word.startsWith("--")) {
      return false;
    } else if (word.length > 1 && word.startsWith("-")) {
      const extra = xargsShortOption(word);
      if (extra < 0) {
        return false;
      }
      index += 1 + extra;
    } else {
      break;
    }
  }
  if (index >= words.length) {
    return true;
  }
  return launchedSafe(words.slice(index));
}

/**
 * Whether every program that find runs with -exec, -execdir, -ok or -okdir is admitted. Quotes and backslashes are
 * removed before the comparison.
 * @param {readonly string[]} words - the words of the find command
 * @returns {boolean}
 */
export function findExecSafe(words) {
  let collecting = false;
  let execWords = [];
  for (const word of words) {
    const bare = stripQuotes(word);
    if (collecting && (bare === ";" || bare === "+")) {
      if (!launchedSafe(execWords)) {
        return false;
      }
      collecting = false;
    } else if (collecting) {
      execWords.push(word);
    } else if (FIND_EXEC_ACTIONS.has(bare)) {
      collecting = true;
      execWords = [];
    }
  }
  return !collecting || launchedSafe(execWords);
}

/**
 * The result of a launcher: the index of the program it runs, or the refusal it earns.
 * @typedef {{ at?: number, refusal?: string }} Launch
 */

/**
 * The part of mise exec that reads the options of the subcommand, then the program after --.
 * @param {readonly string[]} words
 * @param {number} start - the index of the first word after the subcommand
 * @param {string} subcommand
 * @returns {Launch}
 */
function miseSubcommandLaunch(words, start, subcommand) {
  let index = start;
  while (index < words.length) {
    const word = stripQuotes(String(words[index]));
    if (word === "--") {
      return index + 1 < words.length ? { at: index + 1 } : {};
    }
    if (word === "-h" || word === "--help") {
      return {};
    }
    if (word === "-c" || word === "--command" || word.startsWith("--command=") || attached(word, ["-c"])) {
      return { refusal: `'mise ${subcommand} -c' (a command string it cannot classify)` };
    }
    if (MISE_SUB_VALUE_FLAGS.has(word)) {
      index += FLAG_WITH_VALUE_WIDTH;
    } else if (MISE_SUB_FLAGS.has(word) || attached(word, MISE_SUB_ATTACHED)) {
      index += 1;
    } else if (word.startsWith("-")) {
      return { refusal: `'mise ${subcommand} ${word}'` };
    } else {
      return { refusal: `'mise ${subcommand} ${word}' (a tool mise may install first)` };
    }
  }
  return {};
}

/**
 * The mise launcher takes global options before its subcommand; exec and x run the command after its options and --.
 * A word
 * before -- that is no option names a tool mise may install, and a -c command string cannot be classified.
 * @param {readonly string[]} words
 * @returns {Launch}
 */
export function miseLaunch(words) {
  let index = 1;
  let subcommand = "";
  let found = false;
  while (index < words.length && !found) {
    const word = stripQuotes(String(words[index]));
    if (MISE_GLOBAL_VALUE_FLAGS.has(word)) {
      index += FLAG_WITH_VALUE_WIDTH;
    } else if (
      MISE_GLOBAL_FLAGS.has(word) ||
      MISE_GLOBAL_VERSION_FLAGS.has(word) ||
      attached(word, MISE_GLOBAL_ATTACHED)
    ) {
      index += 1;
    } else if (MISE_GLOBAL_HELP_FLAGS.has(word)) {
      return {};
    } else if (word.startsWith("-")) {
      return { refusal: `'mise ${word}'` };
    } else {
      subcommand = word;
      found = true;
      index += 1;
    }
  }
  if (!found || subcommand === "") {
    return {};
  }
  if (!MISE_EXEC_SUBCOMMANDS.has(subcommand)) {
    if (MISE_REFUSED_SUBCOMMANDS.has(subcommand)) {
      return { refusal: `'mise ${subcommand}' (it runs a program this guard cannot classify)` };
    }
    if (MISE_HARMLESS_SUBCOMMANDS.has(subcommand)) {
      return {};
    }
    return { refusal: `'mise ${subcommand}' (a task name, which mise runs)` };
  }
  return miseSubcommandLaunch(words, index, subcommand);
}

/**
 * The nohup launcher runs the command after it, with an optional --.
 * @param {readonly string[]} words
 * @returns {Launch}
 */
export function nohupLaunch(words) {
  const next = stripQuotes(words[1] ?? "");
  if (NOHUP_HARMLESS.has(next)) {
    return {};
  }
  if (next === "--") {
    return words.length > NOHUP_PROGRAM_INDEX ? { at: NOHUP_PROGRAM_INDEX } : {};
  }
  if (next.startsWith("-")) {
    return { refusal: `'nohup ${next}'` };
  }
  return { at: 1 };
}

/**
 * The timeout launcher runs the command after its options and a duration.
 * @param {readonly string[]} words
 * @returns {Launch}
 */
export function timeoutLaunch(words) {
  let index = 1;
  while (index < words.length) {
    const word = stripQuotes(String(words[index]));
    if (TIMEOUT_HARMLESS.has(word)) {
      return {};
    }
    if (word === "--") {
      index += 1;
      break;
    }
    if (TIMEOUT_VALUE_FLAGS.has(word)) {
      index += FLAG_WITH_VALUE_WIDTH;
    } else if (TIMEOUT_FLAGS.has(word) || attached(word, TIMEOUT_ATTACHED)) {
      index += 1;
    } else if (word.startsWith("-")) {
      return { refusal: `'${basename(String(words[0]))} ${word}'` };
    } else {
      break;
    }
  }
  return index + 1 < words.length ? { at: index + 1 } : {};
}

/**
 * The stdbuf launcher runs the command after its buffering options.
 * @param {readonly string[]} words
 * @returns {Launch}
 */
export function stdbufLaunch(words) {
  let index = 1;
  while (index < words.length) {
    const word = stripQuotes(String(words[index]));
    if (word === "--help" || word === "--version") {
      return {};
    }
    if (word === "--") {
      index += 1;
      break;
    }
    if (STDBUF_VALUE_FLAGS.has(word)) {
      index += FLAG_WITH_VALUE_WIDTH;
    } else if (attached(word, STDBUF_ATTACHED)) {
      index += 1;
    } else if (word.startsWith("-")) {
      return { refusal: `'${basename(String(words[0]))} ${word}'` };
    } else {
      break;
    }
  }
  return index < words.length ? { at: index } : {};
}
