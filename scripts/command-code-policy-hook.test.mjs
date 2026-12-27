import assert from "node:assert/strict";
import { closeSync, openSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, runEntry as runEntryProcess, withScratch } from "./lib/entry-run.mjs";

const ENTRY = "scripts/command-code-policy-hook.mjs";
const EXIT_OK = 0;
const EXIT_REFUSED = 2;
const INVALID = /Invalid Command Code hook payload/u;
/** Two mebibytes, a payload that outlives a pipe buffer twice over. */
const TWO_MEBIBYTES = 2_097_152;

await test("the entry refuses a call that names no policy", () => {
  withScratch((dir) => {
    const run = runEntryProcess(ENTRY, { env: hermeticEnv(dir), input: "" });
    assert.equal(run.status, EXIT_REFUSED);
  });
});

await test("the entry refuses a policy it does not delegate, silently", () => {
  withScratch((dir) => {
    const args = ["--hook-directory", dir, "not-a-policy"];
    const run = runEntryProcess(ENTRY, { args, env: hermeticEnv(dir), input: "{}" });
    assert.equal(run.status, EXIT_REFUSED);
    assert.equal(run.stderr, "");
  });
});

await test("the entry refuses a payload that is not a native call", () => {
  withScratch((dir) => {
    const args = ["require-hippo-boundary"];
    const run = runEntryProcess(ENTRY, { args, env: hermeticEnv(dir), input: "not json" });
    assert.equal(run.status, EXIT_REFUSED);
    assert.match(run.stderr, INVALID);
  });
});

await test("an unreadable standard input reads as an empty payload, which the library allows", () => {
  withScratch((dir) => {
    const fd = openSync(path.join(dir, "write-only"), "w");
    try {
      const run = runEntryProcess(ENTRY, { args: ["require-hippo-boundary"], env: hermeticEnv(dir), stdinFd: fd });
      assert.equal(run.status, EXIT_OK);
      assert.equal(run.stderr, "");
    } finally {
      closeSync(fd);
    }
  });
});

await test("the entry reads its whole standard input before it refuses a policy it does not delegate", () => {
  withScratch((dir) => {
    const run = runEntryProcess(ENTRY, {
      args: ["not-a-policy"],
      env: hermeticEnv(dir),
      input: "x".repeat(TWO_MEBIBYTES),
    });
    assert.equal(run.error, undefined);
    assert.equal(run.status, EXIT_REFUSED);
  });
});
