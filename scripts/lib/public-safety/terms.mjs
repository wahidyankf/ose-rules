// The term set: the shapes and literals the scan screens for. It is validated before it is trusted, and every failure
// is a scan error.
import { accessSync, constants, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertCount, eachInTurn, readAll, run, scanError } from "./scan.mjs";
import { byteString, bytesOf, readVars } from "./text.mjs";

/** The classes a term may name. A class outside this closed set is a malformed term set. */
export const TERM_CLASSES = new Set(["maintainer-path", "internal-address", "internal-hostname"]);
/** The kinds a term may take. */
export const TERM_KINDS = new Set(["literal", "regex"]);

const CREDENTIAL_PREFIX = "(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza|glpat-|dop_v1_|-----BEGIN)";
const CREDENTIAL_ASSIGNMENT = String.raw`\b(pass(word)?|secret|token|api[_-]?key|private[_-]?key|credential)[[:space:]]*[:=]`;
const CONNECTION_STRING = "^[a-zA-Z][a-zA-Z0-9+.-]*://[^[:space:]/@]+:[^[:space:]/@]+@";
const OPAQUE_RUN = /[A-Za-z0-9+/=_-]{32,}/gu;
const HIGH_ENTROPY_BITS = 3.5;
const BASE_TWO = 2;
const BITS_PER_LOG = Math.log(BASE_TWO);
const BLANK_LINE = /^[ \t\v\f\r]*$/u;
const COMMENT_LINE = /^[ \t\v\f\r]*#/u;
const TERM_FIELDS = 4;
const GREP_NO_MATCH = 1;
const GREP_MATCH = 0;

/**
 * A validated term. `pattern` is the file that holds the value as grep's pattern list.
 * @typedef {{ cls: string, kind: "literal" | "regex", pattern: string, value: string }} Term
 */

/**
 * Tells whether a grep run over the input matched. Any status other than a match reads as no match, as the shell does.
 * @param {import("./scan.mjs").Scope} scope
 * @param {readonly string[]} args
 * @param {Buffer} input
 * @returns {Promise<boolean>}
 */
export async function grepMatches(scope, args, input) {
  const reply = await run(scope, "grep", args, { input });
  return reply.status === GREP_MATCH;
}

/**
 * Writes a value as the pattern file a grep run reads, one pattern per line.
 * @param {string} file
 * @param {string} value
 */
export function writePattern(file, value) {
  writeFileSync(file, bytesOf(`${value}\n`));
}

/**
 * Tells whether a value holds an opaque run of the credential shape with enough Shannon entropy to look like a secret.
 * @param {string} value
 * @returns {boolean}
 */
export function hasHighEntropyRun(value) {
  for (const match of value.matchAll(OPAQUE_RUN)) {
    const [text = ""] = match;
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const character of text) {
      counts.set(character, (counts.get(character) ?? 0) + 1);
    }
    let bits = 0;
    for (const count of counts.values()) {
      const probability = count / text.length;
      bits -= (probability * Math.log(probability)) / BITS_PER_LOG;
    }
    if (bits >= HIGH_ENTROPY_BITS) {
      return true;
    }
  }
  return false;
}

/**
 * Refuses a term value that carries a credential, a credential assignment, a connection string, or a high-entropy run.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} value
 * @param {number} lineno
 */
async function rejectCredentialShaped(scope, value, lineno) {
  const input = bytesOf(value);
  if (await grepMatches(scope, ["-qE", CREDENTIAL_PREFIX], input)) {
    scanError(`malformed term set at line ${lineno}: value carries a known credential prefix`);
  }
  if (await grepMatches(scope, ["-qiE", CREDENTIAL_ASSIGNMENT], input)) {
    scanError(`malformed term set at line ${lineno}: value looks like a credential assignment`);
  }
  if (await grepMatches(scope, ["-qE", CONNECTION_STRING], input)) {
    scanError(`malformed term set at line ${lineno}: value looks like a connection string`);
  }
  if (hasHighEntropyRun(value)) {
    scanError(`malformed term set at line ${lineno}: value contains a high-entropy opaque run`);
  }
}

/**
 * Tells whether a path can be read.
 * @param {string} file
 * @returns {boolean}
 */
function isReadable(file) {
  try {
    accessSync(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks one term line and returns the term it declares, or undefined for a blank or comment line.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} raw
 * @param {number} lineno
 * @param {string} pattern - the file the term's value is written to
 * @returns {Promise<Term | undefined>}
 */
async function termOf(scope, raw, lineno, pattern) {
  if (BLANK_LINE.test(raw) || COMMENT_LINE.test(raw)) {
    return;
  }
  if (raw.includes("\0")) {
    scanError(`malformed term set at line ${lineno}: value carries a NUL byte`);
  }
  const [cls = "", kind = "", value = "", extra = ""] = readVars(raw, TERM_FIELDS);
  if (extra !== "") {
    scanError(`malformed term set at line ${lineno}: more than three fields`);
  }
  if (cls === "" || kind === "" || value === "") {
    scanError(`malformed term set at line ${lineno}: three tab-separated fields are required`);
  }
  if (!TERM_CLASSES.has(cls)) {
    scanError(`malformed term set at line ${lineno}: unknown class`);
  }
  if (!TERM_KINDS.has(kind)) {
    scanError(`malformed term set at line ${lineno}: unknown kind`);
  }
  writePattern(pattern, value);
  if (kind === "regex") {
    const compiled = await run(scope, "grep", ["-E", "-f", pattern], { input: Buffer.alloc(0) });
    if (compiled.status > GREP_NO_MATCH) {
      scanError(`malformed term set at line ${lineno}: value is not a usable regular expression`);
    }
  }
  await rejectCredentialShaped(scope, value, lineno);
  return { cls, kind: kind === "regex" ? "regex" : "literal", pattern, value };
}

/**
 * Reads, validates, and normalises the term set. Every line is checked in order, and the first fault refuses the scan.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} termsFile - the term set's path, resolved against the scope's directory when it is relative
 * @param {string} work - the scan's private working directory
 * @returns {Promise<Term[]>}
 */
export async function loadTerms(scope, termsFile, work) {
  const file = path.resolve(scope.cwd, termsFile);
  if (!existsSync(file)) {
    scanError("term set is absent: publication is ineligible");
  }
  if (!isReadable(file)) {
    scanError("term set is unreadable: publication is ineligible");
  }
  let text;
  try {
    text = byteString(readFileSync(file));
  } catch {
    return scanError("cannot count the term set");
  }
  const lines = text.split("\n");
  if (lines.at(-1) === "") {
    lines.pop();
  }
  /** @type {Term[]} */
  const terms = [];
  let lineno = 0;
  await eachInTurn(readAll(scope, "termLines", lines), async (raw) => {
    lineno += 1;
    const term = await termOf(scope, raw, lineno, path.join(work, `term-${terms.length + 1}.pattern`));
    if (term !== undefined) {
      terms.push(term);
    }
  });
  assertCount(lineno, lines.length, "the term set ends before its last line");
  if (terms.length === 0) {
    scanError(
      "term set is empty: an empty set cannot be distinguished from having no private terms, so publication is ineligible"
    );
  }
  return terms;
}
