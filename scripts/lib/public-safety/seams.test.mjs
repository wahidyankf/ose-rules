import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { addRangeHistory } from "./history.mjs";
import { runPreflight } from "./preflight.mjs";
import { newScope } from "./scan.mjs";

const EXIT_CLEAN = 0;
const EXIT_BLOCKED = 1;
const EXIT_SCAN_ERROR = 2;
const NUL = "\0";
const FIRST_ONLY_COUNT = 1;
const SECOND_ORDINAL = 2;

/**
 * A fresh directory for one test, removed when the test ends.
 * @param {import("node:test").TestContext} t
 * @returns {string}
 */
function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "public-safety-seams-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

/**
 * Runs the leaf in process with captured sinks, and the given readers and hooks.
 * @param {string} dir
 * @param {string[]} argv
 * @param {{ readers?: Record<string, <T>(items: readonly T[]) => readonly T[]>, hooks?: { afterWorkDir?: (work: string) => void } }} [options]
 * @returns {Promise<{ status: number, out: string, err: string }>}
 */
async function leaf(dir, argv, options = {}) {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  const scope = newScope({
    cwd: dir,
    env: process.env,
    hooks: options.hooks ?? {},
    readers: options.readers ?? {},
    sinks: {
      err: (text) => err.push(text),
      out: (bytes) => out.push(bytes.toString("latin1")),
    },
  });
  const status = await runPreflight(argv, { defaultTerms: path.join(dir, "terms.txt"), scope });
  return { err: err.join(""), out: out.join(""), status };
}

/**
 * A term set with two literal terms, so a loop over the set has a second term to lose.
 * @param {string} dir
 * @returns {string}
 */
function twoTermSet(dir) {
  const file = path.join(dir, "terms.txt");
  writeFileSync(
    file,
    "# comment\nmaintainer-path\tliteral\tzz-seam-term-one\ninternal-hostname\tliteral\tzz-seam-term-two\n"
  );
  return file;
}

/**
 * Discards an output line: the seam tests read results, not sinks.
 */
function discardOutput() {
  // Output is not under test in these cases.
}

/**
 * A reader that yields only the first item of a list.
 * @template T the item type
 * @param {readonly T[]} items
 * @returns {readonly T[]}
 */
function firstOnly(items) {
  return items.slice(0, FIRST_ONLY_COUNT);
}

/**
 * Makes the findings ledger a directory, so a ledger write or read fails.
 * @param {string} work
 */
function asDirectory(work) {
  mkdirSync(path.join(work, "findings.txt"));
}

/**
 * The exit status of a run.
 * @param {{ status: number }} run
 * @returns {number}
 */
function statusOf(run) {
  return run.status;
}

/**
 * A reader that yields nothing.
 * @returns {readonly never[]}
 */
function none() {
  return [];
}

await test("a file list that ends early refuses: the second entry is never screened", async (t) => {
  const dir = tempDir(t);
  const terms = twoTermSet(dir);
  writeFileSync(path.join(dir, "clean.md"), "ordinary text\n");
  writeFileSync(path.join(dir, "term.md"), "notes about zz-seam-term-one\n");
  const list = path.join(dir, "inputs.list");
  writeFileSync(list, `clean.md${NUL}term.md${NUL}`);
  const full = await leaf(dir, ["--surface", "baseline", "--terms", terms, "--file-list", list]);
  assert.equal(full.status, EXIT_BLOCKED);
  const cut = await leaf(dir, ["--surface", "baseline", "--terms", terms, "--file-list", list], {
    readers: { fileList: firstOnly },
  });
  assert.equal(cut.status, EXIT_SCAN_ERROR);
  assert.match(cut.err, /blocked scan-error the input list ends before its last entry/u);
});

await test("a term set that ends early, or a term loop that ends early, refuses", async (t) => {
  const dir = tempDir(t);
  const terms = twoTermSet(dir);
  const notes = path.join(dir, "notes.md");
  writeFileSync(notes, "reach zz-seam-term-two now\n");
  assert.equal(statusOf(await leaf(dir, ["--surface", "baseline", "--terms", terms, "--file", notes])), EXIT_BLOCKED);
  const lines = await leaf(dir, ["--surface", "baseline", "--terms", terms, "--file", notes], {
    readers: { termLines: firstOnly },
  });
  assert.equal(lines.status, EXIT_SCAN_ERROR);
  assert.match(lines.err, /the term set ends before its last line/u);
  const loop = await leaf(dir, ["--surface", "baseline", "--terms", terms, "--file", notes], {
    readers: { screenTerms: firstOnly },
  });
  assert.equal(loop.status, EXIT_SCAN_ERROR);
  assert.match(loop.err, /the term set ends before its last term/u);
});

await test("a matched-input list or a line-number list that ends early refuses before the finding", async (t) => {
  const dir = tempDir(t);
  const terms = twoTermSet(dir);
  const notes = path.join(dir, "term.md");
  writeFileSync(notes, "notes about zz-seam-term-one\n");
  assert.equal(statusOf(await leaf(dir, ["--surface", "baseline", "--terms", terms, "--file", notes])), EXIT_BLOCKED);
  const matched = await leaf(dir, ["--surface", "baseline", "--terms", terms, "--file", notes], {
    readers: { matchedInputs: none },
  });
  assert.equal(matched.status, EXIT_SCAN_ERROR);
  assert.match(matched.err, /blocked scan-error the matched inputs end before the last one/u);
  const lines = await leaf(dir, ["--surface", "baseline", "--terms", terms, "--file", notes], {
    readers: { lineNumbers: none },
  });
  assert.equal(lines.status, EXIT_SCAN_ERROR);
  assert.match(lines.err, /line numbers end before the last one/u);
});

await test("a scanner record list that ends early refuses, and so does the canary that reads the same loop", async (t) => {
  const dir = tempDir(t);
  const terms = twoTermSet(dir);
  const notes = path.join(dir, "notes.md");
  writeFileSync(notes, "ordinary text\n");
  const run = await leaf(dir, ["--surface", "baseline", "--terms", terms, "--file", notes], {
    readers: { scannerRecords: none },
  });
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.err, /blocked scan-error/u);
});

await test("a findings ledger that cannot be counted refuses a clean input; one that cannot be written refuses a term", async (t) => {
  const dir = tempDir(t);
  const terms = twoTermSet(dir);
  const clean = path.join(dir, "clean.md");
  writeFileSync(clean, "ordinary text\n");
  const planted = path.join(dir, "planted.bin");
  writeFileSync(planted, `notes kept at zz-seam-term-one${NUL}\n`);
  const text = path.join(dir, "planted.md");
  writeFileSync(text, "notes kept at zz-seam-term-one\n");
  assert.equal(statusOf(await leaf(dir, ["--surface", "commit", "--terms", terms, "--file", text])), EXIT_BLOCKED);
  assert.equal(statusOf(await leaf(dir, ["--surface", "commit", "--terms", terms, "--file", planted])), EXIT_BLOCKED);
  assert.equal(statusOf(await leaf(dir, ["--surface", "commit", "--terms", terms, "--file", clean])), EXIT_CLEAN);
  const countless = await leaf(dir, ["--surface", "commit", "--terms", terms, "--file", clean], {
    hooks: { afterWorkDir: asDirectory },
  });
  assert.equal(countless.status, EXIT_SCAN_ERROR);
  assert.match(countless.err, /cannot count the findings ledger/u);
  const unwritable = await leaf(dir, ["--surface", "commit", "--terms", terms, "--file", planted], {
    hooks: { afterWorkDir: asDirectory },
  });
  assert.equal(unwritable.status, EXIT_SCAN_ERROR);
  assert.match(unwritable.err, /cannot record a finding in the findings ledger/u);
  assert.ok(!unwritable.err.includes("zz-seam-term-one"));
});

await test("a change list that ends at a record boundary is a shorter list, so only the reader can refuse it", async (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, "repo");
  mkdirSync(repo);
  /**
   * Runs Git in the fixture repository and returns its trimmed output.
   * @param {string[]} args
   * @returns {string}
   */
  const git = (args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", env: process.env }).trim();
  git(["init", "-q"]);
  git(["-c", "user.name=f", "-c", "user.email=f@e.invalid", "commit", "-q", "--allow-empty", "-m", "base"]);
  const base = git(["rev-parse", "HEAD"]);
  writeFileSync(path.join(repo, "a.md"), "a\n");
  writeFileSync(path.join(repo, "z.md"), "z\n");
  git(["add", "-A"]);
  git(["-c", "user.name=f", "-c", "user.email=f@e.invalid", "commit", "-q", "-m", "two"]);
  const head = git(["rev-parse", "HEAD"]);
  const lists = path.join(dir, "lists");
  mkdirSync(lists);
  const scope = newScope({ cwd: repo, env: process.env, sinks: { err: discardOutput, out: discardOutput } });
  const complete = await addRangeHistory(scope, lists, base, head, 1);
  assert.ok(complete.files !== undefined);
  const scoped = newScope({
    cwd: repo,
    env: process.env,
    readers: { changes: firstOnly },
    sinks: { err: discardOutput, out: discardOutput },
  });
  await assert.rejects(
    addRangeHistory(scoped, lists, base, head, SECOND_ORDINAL),
    /change list ends before its last record/u
  );
});
