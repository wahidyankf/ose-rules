import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChanges, nulList } from "./history.mjs";
import {
  addedLines,
  byteString,
  bytesOf,
  isCommitId,
  readVars,
  splitNul,
  stripNewlines,
  utf8ByteString,
} from "./text.mjs";

const SHORT_HEX_LENGTH = 7;
const LONG_HEX_LENGTH = 64;
const MAX_SHORT_LENGTH = SHORT_HEX_LENGTH - 1;
const FOUR_FIELDS = 4;
const THREE_FIELDS = 3;
const RECORD_PAIRS = 2;

await test("text helpers read bytes, NUL-delimited records, and trailing newlines exactly", () => {
  assert.equal(byteString(bytesOf("é")), "é");
  assert.equal(utf8ByteString("é"), byteString(Buffer.from("é", "utf8")));
  assert.deepEqual(splitNul("a\0b"), { records: ["a"], tail: "b" });
  assert.deepEqual(splitNul("a\0"), { records: ["a"], tail: "" });
  assert.equal(stripNewlines("text\n\n"), "text");
});

await test("readVars splits a line the way the shell's read builtin does with a tab separator", () => {
  assert.deepEqual(readVars("a\tb\tc", FOUR_FIELDS), ["a", "b", "c", ""]);
  assert.deepEqual(readVars("\ta\t\tb\tc\td\t", FOUR_FIELDS), ["a", "b", "c", "d"]);
  assert.deepEqual(readVars("a", THREE_FIELDS), ["a", "", ""]);
});

await test("a commit ID is seven to sixty-four hexadecimal digits", () => {
  assert.equal(isCommitId("abcdef1"), true);
  assert.equal(isCommitId("a".repeat(MAX_SHORT_LENGTH)), false);
  assert.equal(isCommitId("a".repeat(LONG_HEX_LENGTH + 1)), false);
});

await test("addedLines places each added line at its line number, and reads a binary change as none", () => {
  assert.deepEqual(addedLines("@@ -0,0 +1,2 @@\n+one\n+two\n"), { binary: false, text: "one\ntwo\n" });
  assert.deepEqual(addedLines("@@ -1 +3 @@\n+three\n"), { binary: false, text: "\n\nthree\n" });
  assert.deepEqual(addedLines("Binary files a/x and b/x differ\n"), { binary: true, text: "" });
  assert.deepEqual(addedLines("@@ -1 +x @@\n+kept\n"), { binary: false, text: "" });
  assert.deepEqual(addedLines("@@ -1 +1 @@\n-removed\n"), { binary: false, text: "" });
});

await test("change records are parsed in pairs, a rename carries a new name, and a cut record refuses", () => {
  assert.equal(parseChanges("A\0a.md\0A\0z.md\0").length, RECORD_PAIRS);
  assert.deepEqual(parseChanges("R100\0old.md\0new.md\0"), [{ next: "new.md", old: "old.md", status: "R100" }]);
  assert.equal(parseChanges("").length, 0);
  assert.throws(() => parseChanges("A\0a.md"), /change list is truncated/u);
  assert.throws(() => parseChanges("R100\0old.md\0"), /change list is truncated/u);
  assert.throws(() => parseChanges("A"), /change list is truncated/u);
  assert.equal(nulList(["a", "b"]).toString("latin1"), "a\0b\0");
});
