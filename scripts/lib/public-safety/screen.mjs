// Term screening: every input is screened against every term, a prohibited path is named as a blocked path, and each
// finding is appended to the findings ledger.
import { appendFileSync } from "node:fs";
import { assertCount, eachInTurn, readAll, run, scanError } from "./scan.mjs";
import { grepMatches } from "./terms.mjs";
import { byteString, bytesOf, splitNul, utf8ByteString } from "./text.mjs";

/** The name a prohibited path is reported as: a name that matched is never printed. */
export const BLOCKED_PATH = "<blocked-path>";
const KIBIBYTE = 1024;
const ARGUMENT_KIBIBYTES = 64;
const ARGUMENT_BUDGET = ARGUMENT_KIBIBYTES * KIBIBYTE;
const GREP_ERROR = 2;
const DIGITS = /^[0-9]+$/u;

/**
 * An input the scan screens: its label is what a finding names, and its file is the path a program reads.
 * @typedef {{ label: string, file: string }} Input
 */

/**
 * The findings ledger. A canary keeps its own ledger, so a proof never becomes a finding.
 * @typedef {{ path: string }} Ledger
 */

/**
 * Appends one finding to the ledger. A finding that cannot be recorded must not leave the verdict clean.
 * @param {Ledger} ledger
 * @param {string} cls
 * @param {string} shown
 * @param {string | number} line
 */
export function appendFinding(ledger, cls, shown, line) {
  try {
    appendFileSync(ledger.path, bytesOf(`[public-safety] finding ${cls} ${shown}:${line}\n`));
  } catch {
    scanError("cannot record a finding in the findings ledger");
  }
}

/**
 * Tells whether a term holds in a path: a literal is a substring, and a regular expression is a grep match.
 * @param {import("./scan.mjs").Scope} scope
 * @param {import("./terms.mjs").Term} term
 * @param {string} candidate - a byte string
 * @returns {Promise<boolean>}
 */
async function termHolds(scope, term, candidate) {
  if (term.kind === "literal") {
    return candidate.includes(term.value);
  }
  return grepMatches(scope, ["-qE", "-f", term.pattern], bytesOf(candidate));
}

/**
 * The name a path is reported as: a path that holds a term is replaced by the blocked-path marker.
 * @param {import("./scan.mjs").Scope} scope
 * @param {readonly import("./terms.mjs").Term[]} terms
 * @param {string} candidate - a byte string
 * @returns {Promise<string>}
 */
export async function screenPath(scope, terms, candidate) {
  /** @type {string[]} */
  const holding = [];
  await eachInTurn(terms, async (term) => {
    if (holding.length === 0 && (await termHolds(scope, term, candidate))) {
      holding.push(term.value);
    }
  });
  return holding.length > 0 ? BLOCKED_PATH : candidate;
}

/**
 * Groups operating-system names into grep runs that stay under the argument budget.
 * @param {readonly string[]} files
 * @returns {string[][]}
 */
function batchesOf(files) {
  /** @type {string[][]} */
  const batches = [];
  let batch = [];
  let size = 0;
  for (const file of files) {
    const cost = Buffer.byteLength(file) + 1;
    if (batch.length > 0 && size + cost > ARGUMENT_BUDGET) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(file);
    size += cost;
  }
  if (batch.length > 0) {
    batches.push(batch);
  }
  return batches;
}

/**
 * The files that match a term. A grep error on any batch means a file was never screened, which refuses the scan.
 * @param {import("./scan.mjs").Scope} scope
 * @param {"E" | "F"} mode
 * @param {string} pattern
 * @param {readonly string[]} files - operating-system names
 * @returns {Promise<string[]>}
 */
async function matchingFiles(scope, mode, pattern, files) {
  /** @type {string[]} */
  const matched = [];
  await eachInTurn(batchesOf(files), async (batch) => {
    const reply = await run(scope, "grep", [`-l${mode}`, "--null", "-f", pattern, "--", ...batch]);
    if (reply.status >= GREP_ERROR) {
      scanError("term screening did not run");
    }
    matched.push(...splitNul(byteString(reply.stdout)).records);
  });
  return matched;
}

/**
 * The line numbers a term matches on in one file. A binary match names no line and reads as none.
 * @param {import("./scan.mjs").Scope} scope
 * @param {"E" | "F"} mode
 * @param {string} pattern
 * @param {string} file - an operating-system name
 * @returns {Promise<string[]>}
 */
async function matchingLines(scope, mode, pattern, file) {
  const reply = await run(scope, "grep", [`-n${mode}`, "-f", pattern, "--", file]);
  return byteString(reply.stdout)
    .split("\n")
    .map((line) => {
      const colon = line.indexOf(":");
      return colon === -1 ? line : line.slice(0, colon);
    })
    .filter((field) => DIGITS.test(field));
}

/**
 * Records the findings of one term in one matched input: the path as a finding, and each line it matches on.
 * @param {{ scope: import("./scan.mjs").Scope, terms: readonly import("./terms.mjs").Term[], ledger: Ledger, labels: Map<string, string> }} context
 * @param {import("./terms.mjs").Term} term
 * @param {"E" | "F"} mode
 * @param {string} file - an operating-system name
 */
async function recordMatch(context, term, mode, file) {
  const { scope, terms, ledger, labels } = context;
  const label = labels.get(file) ?? utf8ByteString(file);
  const shown = await screenPath(scope, terms, label);
  const lines = await matchingLines(scope, mode, term.pattern, file);
  if (lines.length === 0) {
    appendFinding(ledger, term.cls, shown, 0);
  }
  let seen = 0;
  for (const line of readAll(scope, "lineNumbers", lines)) {
    seen += 1;
    appendFinding(ledger, term.cls, shown, line);
  }
  assertCount(seen, lines.length, "a matched input's line numbers end before the last one");
}

/**
 * Screens every input against every term. Each term's pass reads the whole matched list and each matched input's line
 * numbers; a list that ends early refuses the scan.
 * @param {{ scope: import("./scan.mjs").Scope, terms: readonly import("./terms.mjs").Term[], inputs: readonly Input[], ledger: Ledger }} context
 */
export async function screenAllTerms(context) {
  const { scope, terms, inputs, ledger } = context;
  const labels = new Map(inputs.map((input) => [input.file, input.label]));
  const files = inputs.map((input) => input.file);
  let seenTerms = 0;
  await eachInTurn(readAll(scope, "screenTerms", terms), async (term) => {
    seenTerms += 1;
    const mode = term.kind === "regex" ? "E" : "F";
    const matched = await matchingFiles(scope, mode, term.pattern, files);
    let seen = 0;
    await eachInTurn(readAll(scope, "matchedInputs", matched), async (file) => {
      seen += 1;
      await recordMatch({ labels, ledger, scope, terms }, term, mode, file);
    });
    assertCount(seen, matched.length, "the matched inputs end before the last one");
  });
  assertCount(seenTerms, terms.length, "the term set ends before its last term");
}
