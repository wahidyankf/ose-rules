// Bash text primitives the HIPPO guard depends on. The shell guard ran under en_US.UTF-8, whose character classes
// these reproduce: [[:space:]] is ASCII white space plus the Unicode spaces glibc lists, and [[:alnum:]] is the
// Unicode alphabetic and decimal-digit characters. Each helper names the shell operation it stands for.

/** The characters of bash's [[:space:]] class, without its brackets. */
export const SPACE_CHARS =
  String.raw`\t\n\v\f\r \u{1680}\u{2000}-\u{2006}\u{2008}-\u{200a}\u{2028}\u{2029}\u{205f}` + String.raw`\u{3000}`;
/** The characters of bash's [[:alnum:]] class, without its brackets. */
export const ALNUM_CHARS = String.raw`\p{Alphabetic}\p{Nd}`;
export const SPACE = `[${SPACE_CHARS}]`;
/** A single character that is not a bash [[:space:]] character. */
export const NOT_SPACE = `[^${SPACE_CHARS}]`;
const LEADING_SPACE = new RegExp(`^${SPACE}+`, "u");
const FIRST_SPACE = new RegExp(SPACE, "u");
const QUOTES_AND_BACKSLASHES = /["'\\]/gu;
const IFS_WHITESPACE = /[ \t\n]+/u;
const TRAILING_NEWLINES = /\n+$/u;
/** The NUL character, which a command substitution drops. */
const NUL_CHARACTER = String.fromCodePoint(0);

/**
 * Removes the leading [[:space:]] characters, as ${seg#"${seg%%[![:space:]]*}"} does.
 * @param {string} text
 * @returns {string}
 */
export function stripLeadingSpace(text) {
  return text.replace(LEADING_SPACE, "");
}

/**
 * The text before the first [[:space:]] character, as ${seg%%[[:space:]]*} keeps it.
 * @param {string} text
 * @returns {string}
 */
export function beforeFirstSpace(text) {
  const found = FIRST_SPACE.exec(text);
  return found === null ? text : text.slice(0, found.index);
}

/**
 * Removes the double quotes, single quotes and backslashes, as ${word//[\"\'\\]/} does.
 * @param {string} text
 * @returns {string}
 */
export function stripQuotes(text) {
  return text.replaceAll(QUOTES_AND_BACKSLASHES, "");
}

/**
 * The part after the last slash, which is what the shell's trailing-pattern removal of the directory part leaves.
 * @param {string} text
 * @returns {string}
 */
export function basename(text) {
  return text.slice(text.lastIndexOf("/") + 1);
}

/**
 * The words read by read -a with the default IFS: runs of spaces, tabs and newlines separate them.
 * @param {string} text
 * @returns {string[]}
 */
export function splitWords(text) {
  return text.split(IFS_WHITESPACE).filter((word) => word !== "");
}

/**
 * The text a command substitution yields: NUL bytes are dropped and trailing newlines are removed.
 * @param {string} text
 * @returns {string}
 */
export function captured(text) {
  return text.replaceAll(NUL_CHARACTER, "").replace(TRAILING_NEWLINES, "");
}
