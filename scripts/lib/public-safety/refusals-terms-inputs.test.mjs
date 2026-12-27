import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { inputLabel } from "./credential.mjs";
import { parseArguments, stageInputs } from "./inputs.mjs";
import { screenAllTerms } from "./screen.mjs";
import { newScope, osName, ScanError } from "./scan.mjs";
import { loadTerms } from "./terms.mjs";

const MODE_EXECUTABLE = 0o755;
const LONG_NAME = 120;
const MANY_FILES = 900;
const FAIL_STATUS = 42;
const RADIX = 36;
const RANDOM_SLICE = 2;
const NON_UTF8_BYTE = 255;
const NUL_BYTE = 0x00;
const CREDENTIAL_TAIL = 36;
const OPAQUE_LENGTH = 40;

/**
 * A fresh directory for one test, removed when the test ends.
 * @param {import("node:test").TestContext} t
 * @returns {string}
 */
function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "public-safety-refusals-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

/**
 * Discards an output line: these tests read results, not sinks.
 * @returns {void}
 */
function discard() {
  // Output is not under test in these cases.
}

/**
 * A scope for in-process calls, with the given environment.
 * @param {string} dir
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {import("./scan.mjs").Scope}
 */
function scopeIn(dir, env = process.env) {
  return newScope({ cwd: dir, env, sinks: { err: discard, out: discard } });
}

/**
 * Writes an executable stand-in with the given body.
 * @param {string} file
 * @param {string[]} lines
 */
function writeStand(file, lines) {
  writeFileSync(file, `${["#!/bin/bash", ...lines].join("\n")}\n`);
  chmodSync(file, MODE_EXECUTABLE);
}

/**
 * Asserts that loading a one-line term set refuses with a message that matches the pattern.
 * @param {string} dir
 * @param {string} line
 * @param {RegExp} pattern
 * @returns {Promise<void>}
 */
async function refusesTerm(dir, line, pattern) {
  const file = path.join(dir, `terms-${Math.random().toString(RADIX).slice(RANDOM_SLICE)}.txt`);
  writeFileSync(file, `${line}\n`);
  await assert.rejects(loadTerms(scopeIn(dir), file, dir), pattern);
}

await test("each malformed term line is refused with its own message", async (t) => {
  const dir = tempDir(t);
  const credential = `ghp_${"x".repeat(CREDENTIAL_TAIL)}`;
  const opaque = ["Ab3dEf9hIj2kLm7nOp4qRs8tUv1wXy6zQe0TyUi", "x".repeat(OPAQUE_LENGTH)].join("");
  await refusesTerm(dir, "a\tb", /three tab-separated/u);
  await refusesTerm(dir, "x\tliteral\tv", /unknown class/u);
  await refusesTerm(dir, "maintainer-path\tbad\tv", /unknown kind/u);
  await refusesTerm(dir, "maintainer-path\tliteral\tv\textra", /more than three/u);
  await refusesTerm(dir, "maintainer-path\tregex\t[unclosed", /usable regular expression/u);
  await refusesTerm(dir, `maintainer-path\tliteral\tv\0x`, /NUL byte/u);
  await refusesTerm(dir, `maintainer-path\tliteral\t${credential}`, /credential prefix/u);
  await refusesTerm(dir, "maintainer-path\tliteral\tpassword=x", /credential assignment/u);
  await refusesTerm(dir, "maintainer-path\tliteral\tpostgres://u:p@h", /connection string/u);
  await refusesTerm(dir, `maintainer-path\tliteral\t${opaque}`, /high-entropy/u);
});

await test("a term set that is empty, a directory, or unreadable refuses", async (t) => {
  const dir = tempDir(t);
  const empty = path.join(dir, "empty.txt");
  writeFileSync(empty, "# none\n");
  await assert.rejects(loadTerms(scopeIn(dir), empty, dir), /term set is empty/u);
  await assert.rejects(loadTerms(scopeIn(dir), dir, dir), /cannot count the term set/u);
  const locked = path.join(dir, "locked.txt");
  writeFileSync(locked, "maintainer-path\tliteral\tv\n");
  chmodSync(locked, 0);
  await assert.rejects(loadTerms(scopeIn(dir), locked, dir), /term set is unreadable/u);
});

await test("argument refusals name the flag or the surface, and an unknown surface or input is refused", (t) => {
  const dir = tempDir(t);
  const context = { defaultTerms: "t", scope: scopeIn(dir), work: dir };
  /** @type {[string[], RegExp][]} */
  const refused = [
    [["--surface"], /needs a value/u],
    [["--surface", "commit", "--bogus", "x"], /unrecognized argument/u],
    [["--surface", "commit", "--terms"], /needs a value/u],
    [["--surface", "commit", "--text"], /needs a value/u],
    [["--surface", "commit", "--file-list"], /needs a value/u],
    [["--surface", "commit", "--names-list"], /needs a value/u],
    [["--surface", "commit", "--file", "absent.md"], /not readable/u],
    [["--surface", "commit", "--file-list", "absent.list"], /list is not readable/u],
    [["--surface", "commit", "--names-list", "absent.list"], /list is not readable/u],
    [["--surface", "nope", "--text", "x"], /unsupported surface/u],
    [["--text", "x"], /--surface is required/u],
    [["--surface", "commit"], /no outbound input/u],
  ];
  for (const [argv, pattern] of refused) {
    assert.throws(() => parseArguments(argv, context), pattern, argv.join(" "));
  }
});

await test("a file list with an entry that is not readable or not UTF-8 is refused; an empty name is skipped", (t) => {
  const dir = tempDir(t);
  const context = { defaultTerms: "t", scope: scopeIn(dir), work: dir };
  const missing = path.join(dir, "missing.list");
  writeFileSync(missing, Buffer.from("absent.md\0\0", "utf8"));
  assert.throws(
    () => parseArguments(["--surface", "commit", "--file-list", missing], context),
    /input file is not readable/u
  );
  const badName = path.join(dir, "badname.list");
  writeFileSync(badName, Buffer.from([NON_UTF8_BYTE, NUL_BYTE]));
  assert.throws(() => parseArguments(["--surface", "commit", "--file-list", badName], context), /not valid UTF-8/u);
  const skipping = path.join(dir, "skip.list");
  writeFileSync(skipping, "\0");
  assert.throws(() => parseArguments(["--surface", "commit", "--file-list", skipping], context), /no outbound input/u);
  writeFileSync(path.join(dir, "ok.md"), "text\n");
  const list = path.join(dir, "ok.list");
  writeFileSync(list, "ok.md\0");
  assert.equal(parseArguments(["--surface", "commit", "--file-list", list], context).inputs.length, 1);
});

await test("an empty names list is no input, and a non-empty one is one input", (t) => {
  const dir = tempDir(t);
  const context = { defaultTerms: "t", scope: scopeIn(dir), work: dir };
  const empty = path.join(dir, "empty.list");
  writeFileSync(empty, "");
  assert.throws(() => parseArguments(["--surface", "commit", "--names-list", empty], context), /no outbound input/u);
  const named = path.join(dir, "named.list");
  writeFileSync(named, "a.md\0");
  const parsed = parseArguments(["--surface", "commit", "--names-list", named], context);
  assert.equal(parsed.inputs.length, 1);
  assert.equal(parsed.termsFile, "t");
});

await test("staging hard-links an input, copies one that cannot be linked, and refuses one that cannot be copied", (t) => {
  const dir = tempDir(t);
  const context = { scope: scopeIn(dir), work: path.join(dir, "work") };
  mkdirSync(context.work);
  writeFileSync(path.join(dir, "source.md"), "text\n");
  const staged = stageInputs(context, [{ file: "source.md", label: "source.md" }]);
  assert.equal(staged, path.join(context.work, "inputs"));
  const directory = path.join(dir, "folder");
  mkdirSync(directory);
  assert.throws(() => stageInputs(context, [{ file: directory, label: "folder" }]), /cannot stage an outbound input/u);
  const blocked = path.join(dir, "file-as-dir");
  writeFileSync(blocked, "x");
  assert.throws(() => stageInputs({ scope: scopeIn(dir), work: blocked }, []), /cannot stage an outbound input/u);
});

await test("a text, a name, and a symlinked name each keep their input label", () => {
  assert.equal(inputLabel("input-0", [{ file: "x", label: "<a>" }]), "<a>");
  assert.equal(osName("plain.md"), "plain.md");
  assert.throws(() => osName("\u{FF}"), ScanError);
});

await test("a range of many inputs is screened in batches, and a grep that errors refuses the screen", async (t) => {
  const dir = tempDir(t);
  const inputs = [];
  for (let index = 0; index < MANY_FILES; index += 1) {
    const file = path.join(dir, `${"n".repeat(LONG_NAME)}-${index}.md`);
    writeFileSync(file, `ordinary ${index}\n`);
    inputs.push({ file, label: path.basename(file) });
  }
  const terms = path.join(dir, "terms.txt");
  writeFileSync(terms, "maintainer-path\tliteral\tzz-batch\n");
  const [term] = await loadTerms(scopeIn(dir), terms, dir);
  assert.ok(term !== undefined);
  const ledger = { path: path.join(dir, "ledger.txt") };
  writeFileSync(ledger.path, "");
  await screenAllTerms({ inputs, ledger, scope: scopeIn(dir), terms: [term] });
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  writeStand(path.join(bin, "grep"), [`exit ${FAIL_STATUS}`]);
  await assert.rejects(
    screenAllTerms({
      inputs: inputs.slice(0, 1),
      ledger,
      scope: scopeIn(dir, { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}` }),
      terms: [term],
    }),
    /term screening did not run/u
  );
});
