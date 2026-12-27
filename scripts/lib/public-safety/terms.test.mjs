import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { inputLabel } from "./credential.mjs";
import { newScope } from "./scan.mjs";
import { approvedDigest, platformName } from "./scanner.mjs";
import { hasHighEntropyRun, loadTerms, writePattern } from "./terms.mjs";

const RUN_LENGTH = 40;
const TERM_FILE_NAME = "terms.txt";

/**
 * A fresh directory for one test, removed when the test ends.
 * @param {import("node:test").TestContext} t
 * @returns {string}
 */
function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "public-safety-terms-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

await test("a high-entropy opaque run is found, and ordinary text is not", () => {
  const random = ["Ab3dEf9hIj2kLm7nOp4qRs8tUv1wXy6zQe0TyUi", "x".repeat(RUN_LENGTH)].join(" ");
  assert.equal(hasHighEntropyRun(random), true);
  assert.equal(hasHighEntropyRun("x".repeat(RUN_LENGTH)), false);
  assert.equal(hasHighEntropyRun("ordinary text with no run"), false);
});

await test("the term set loads its valid lines and skips blank and comment lines", async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, TERM_FILE_NAME);
  writeFileSync(file, "# comment\n\n   \nmaintainer-path\tliteral\tzz-one\n");
  const terms = await loadTerms(newScope({ cwd: dir, env: process.env }), file, dir);
  const [first] = terms;
  assert.equal(terms.length, 1);
  assert.ok(first !== undefined);
  assert.equal(first.value, "zz-one");
  assert.equal(readFileSync(first.pattern, "utf8"), "zz-one\n");
  await assert.rejects(
    loadTerms(newScope({ cwd: dir, env: process.env }), path.join(dir, "absent.txt"), dir),
    /term set is absent/u
  );
});

await test("a pattern file holds its value as one line", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "pattern.txt");
  writePattern(file, "zz");
  assert.equal(readFileSync(file, "utf8"), "zz\n");
});

await test("the scanner's platform names and approved digests match the pinned table", () => {
  assert.equal(platformName("linux", "x64"), "linux_amd64");
  assert.equal(platformName("darwin", "arm64"), "darwin_arm64");
  assert.equal(platformName("win32", "x64"), undefined);
  assert.equal(platformName("linux", "ia32"), undefined);
  assert.equal(approvedDigest("linux_amd64"), "f863ea3a8d786f7d097870496c977944cce7372a2fe1e56707d965016e543ece");
  assert.equal(approvedDigest("plan9_mips"), undefined);
});

await test("a scanner-reported file takes its input's label, and any other name stands for itself", () => {
  const inputs = [{ file: "/w/text-1", label: "<commit-text-1>" }];
  assert.equal(inputLabel("/tmp/x/input-0", inputs), "<commit-text-1>");
  assert.equal(inputLabel("/tmp/x/input-9", inputs), "input-9");
  assert.equal(inputLabel("/tmp/x/canary.txt", inputs), "canary.txt");
  assert.equal(inputLabel("input-0", []), "input-0");
});
