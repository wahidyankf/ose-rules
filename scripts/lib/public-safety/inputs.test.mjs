// The leaf's argument pass: its flags, the values they take, and the names lists it reads.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parseArguments } from "./inputs.mjs";
import { newScope, ScanError } from "./scan.mjs";
import { isolatedEnv, tempDir } from "./test-harness.mjs";

/**
 * A pass context over a directory the test owns.
 * @param {string} dir
 * @returns {{ scope: import("./scan.mjs").Scope, work: string, defaultTerms: string }}
 */
function passContext(dir) {
  return { defaultTerms: path.join(dir, "terms.txt"), scope: newScope({ cwd: dir, env: isolatedEnv() }), work: dir };
}

/**
 * Asserts that an argument pass refuses with the given scan error.
 * @param {(string | Buffer)[]} argv
 * @param {string} dir
 * @param {string} message
 */
function assertRefused(argv, dir, message) {
  assert.throws(
    () => parseArguments(argv, passContext(dir)),
    (caught) => caught instanceof ScanError && caught.message === message
  );
}

await test("a names list that is a directory refuses, since it cannot be read as a list", (t) => {
  const dir = tempDir(t);
  assertRefused(["--surface", "baseline", "--names-list", dir], dir, "cannot stage the names list");
});

await test("an unknown flag is refused as unrecognized, even with no value after it", (t) => {
  const dir = tempDir(t);
  assertRefused(["--surface", "baseline", "--bogus"], dir, "unrecognized argument");
  assertRefused(["--surface", "baseline", "--bogus", "value"], dir, "unrecognized argument");
});

await test("a flag that takes a value and has none is refused as missing its value", (t) => {
  const dir = tempDir(t);
  assertRefused(["--surface", "baseline", "--text"], dir, "--text needs a value");
});

await test("a text argument given as bytes is staged byte for byte, with one newline after it", (t) => {
  const dir = tempDir(t);
  const parsed = parseArguments(["--surface", "commit", "--text", Buffer.from("bytes \0 kept")], passContext(dir));
  assert.equal(parsed.surface, "commit");
  assert.equal(parsed.inputs.length, 1);
  const [input] = parsed.inputs;
  assert.ok(input !== undefined);
  assert.equal(readFileSync(input.file, "latin1"), "bytes \0 kept\n");
});
