// Byte-level text helpers for the public-safety scan. Every byte of a file, a list, or a Git record is one character of
// a byte string (latin1), so comparisons and output match the shell's bytes exactly.
const NUL = "\0";
const NEWLINE = "\n";
const DECIMAL = 10;
const COMMIT_ID = /^[0-9a-fA-F]{7,64}$/u;
const LEADING_TABS = /^\t+/u;
const TRAILING_TABS = /\t+$/u;
const TRAILING_NEWLINES = /\n+$/u;
const BINARY_NOTICE = "Binary files ";
const HUNK_HEADER = "@@ ";
const HUNK_START = /^@@ -[0-9,]+ \+/u;
const HUNK_FIELD_SEPARATOR = /[, ]/u;
const ADDED_LINE = "+";

/**
 * The byte string of a file's bytes.
 * @param {Buffer} bytes
 * @returns {string}
 */
export function byteString(bytes) {
  return bytes.toString("latin1");
}

/**
 * The bytes of a byte string.
 * @param {string} text
 * @returns {Buffer}
 */
export function bytesOf(text) {
  return Buffer.from(text, "latin1");
}

/**
 * The byte string of a text as UTF-8 encodes it, for a value that arrives from the command line or the environment.
 * @param {string} text
 * @returns {string}
 */
export function utf8ByteString(text) {
  return Buffer.from(text, "utf8").toString("latin1");
}

/**
 * Splits a NUL-delimited list into its records. A record without its NUL is the tail, which a complete list lacks.
 * @param {string} text
 * @returns {{ records: string[], tail: string }}
 */
export function splitNul(text) {
  const parts = text.split(NUL);
  const [tail = ""] = parts.splice(-1);
  return { records: parts, tail };
}

/**
 * Removes the trailing newlines of a text, as a shell command substitution does.
 * @param {string} text
 * @returns {string}
 */
export function stripNewlines(text) {
  return text.replace(TRAILING_NEWLINES, "");
}

/**
 * Splits a line into its variables the way the shell's read builtin does with a tab as its only separator: leading
 * tabs are dropped, a run of tabs separates two variables, and the last variable keeps the rest with its trailing
 * tabs dropped.
 * @param {string} line
 * @param {number} count
 * @returns {string[]}
 */
export function readVars(line, count) {
  let rest = line.replace(LEADING_TABS, "");
  /** @type {string[]} */
  const vars = [];
  for (let index = 1; index < count; index += 1) {
    const tab = rest.indexOf("\t");
    if (tab === -1) {
      vars.push(rest);
      rest = "";
    } else {
      vars.push(rest.slice(0, tab));
      rest = rest.slice(tab).replace(LEADING_TABS, "");
    }
  }
  vars.push(rest.replace(TRAILING_TABS, ""));
  return vars;
}

/**
 * Tells whether a text is a commit ID: seven to sixty-four hexadecimal digits.
 * @param {string} text
 * @returns {boolean}
 */
export function isCommitId(text) {
  return COMMIT_ID.test(text);
}

/**
 * Reads one file's zero-context diff and returns the lines it adds, each at the line number it occupies after the
 * change, with blank lines between, so a finding names a real location. A binary change has no text to read.
 * @param {string} diff
 * @returns {{ binary: boolean, text: string }}
 */
export function addedLines(diff) {
  /** @type {Map<number, string>} */
  const added = new Map();
  let line = 0;
  let last = 0;
  let inHunk = false;
  for (const record of diff.split(NEWLINE)) {
    if (record.startsWith(BINARY_NOTICE)) {
      return { binary: true, text: "" };
    }
    if (record.startsWith(HUNK_HEADER)) {
      const [field = ""] = record.replace(HUNK_START, "").split(HUNK_FIELD_SEPARATOR);
      const start = Number.parseInt(field, DECIMAL);
      line = Number.isNaN(start) ? 0 : start;
      inHunk = true;
    } else if (inHunk && record.startsWith(ADDED_LINE)) {
      added.set(line, record.slice(1));
      last = Math.max(last, line);
      line += 1;
    }
  }
  let text = "";
  for (let index = 1; index <= last; index += 1) {
    text += `${added.get(index) ?? ""}${NEWLINE}`;
  }
  return { binary: false, text };
}
