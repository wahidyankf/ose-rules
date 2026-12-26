// The package-manager judgements of the HIPPO guard: which npm command a verb resolves to, whether a no-install tool
// spelling is admitted, and which word a pnpm command names. Each helper names the shell function it replaces.
import { ADMITTED_TOOLS, NPM_COMMANDS, PNPM_VALUE_FLAGS } from "./hippo-guard-rules.mjs";

/** The words a pnpm global option takes with its value: the option and the value after it. */
const VALUE_FLAG_WIDTH = 2;
const UPPER_CASE = /\p{Lu}/u;
const ASCII_UPPER_CASE = /^[A-Z]$/u;

/**
 * The command npm runs for a verb: camelCase becomes kebab-case, an exact command or alias wins, and otherwise a
 * prefix that one command or alias starts with stands for it. Empty when npm knows none.
 * @param {string} verb
 * @returns {string}
 */
export function npmCommand(verb) {
  let kebab = "";
  for (const letter of verb) {
    // Tr lowercases only the ASCII capitals, so any other capital letter is kept as it is.
    kebab += UPPER_CASE.test(letter) ? `-${ASCII_UPPER_CASE.test(letter) ? letter.toLowerCase() : letter}` : letter;
  }
  if (kebab === "") {
    return "";
  }
  const exact = NPM_COMMANDS.get(kebab);
  if (exact !== undefined) {
    return exact;
  }
  const prefixed = [...NPM_COMMANDS].filter(([name]) => name.startsWith(kebab));
  return prefixed.length === 1 ? String(prefixed[0]?.[1]) : "";
}

/**
 * Whether the words run one admitted tool after a no-install flag, which may repeat, and an optional separator.
 * @param {readonly string[]} words - the words after the launcher
 * @param {string} flag - the no-install flag
 * @param {boolean} separator - whether a -- may follow the flag
 * @returns {boolean}
 */
export function unadmittedTool(words, flag, separator) {
  let index = 0;
  while (words[index] === flag) {
    index += 1;
  }
  if (index === 0) {
    return false;
  }
  if (separator && words[index] === "--") {
    index += 1;
  }
  return ADMITTED_TOOLS.has(words[index] ?? "");
}

/**
 * The index of the verb in a pnpm command, past pnpm's global options, or undefined when the words name no verb.
 * @param {readonly string[]} words
 * @returns {number | undefined}
 */
export function pnpmVerbIndex(words) {
  let index = 1;
  while (index < words.length) {
    const word = String(words[index]);
    if (PNPM_VALUE_FLAGS.has(word)) {
      index += VALUE_FLAG_WIDTH;
    } else if (word.startsWith("-")) {
      index += 1;
    } else {
      return index;
    }
  }
}

/**
 * Whether the words run an admitted tool through pnpm exec, judged by the first word after exec.
 * @param {readonly string[]} words
 * @returns {boolean}
 */
export function pnpmExecAdmitted(words) {
  return ADMITTED_TOOLS.has(words[0] ?? "");
}
