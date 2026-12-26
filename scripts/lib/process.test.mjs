import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  capture,
  captureSync,
  envWithout,
  exitStatus,
  inheritSync,
  linesOf,
  stdio,
  stripTrailingNewlines,
} from "./process.mjs";

const EXIT_CODE = 3;
const SIGTERM_STATUS = 143;
const NOT_FOUND = 127;
const NOT_EXECUTABLE = 126;
const KIBIBYTE = 1024;
const LARGE_INPUT = KIBIBYTE * KIBIBYTE;
const SHELL_SIGNAL_BASE = 128;
const EXPECTED_WRITES = 2;
const dir = mkdtempSync(path.join(os.tmpdir(), "process-test-"));
const plainFile = path.join(dir, "not-executable");
writeFileSync(plainFile, "data\n", { mode: 0o644 });

await test("envWithout removes the named variables and keeps the rest", () => {
  assert.deepEqual(envWithout({ A: "1", B: "2", C: "3" }, ["B", "Z"]), { A: "1", C: "3" });
});

await test("exitStatus returns a status, maps a signal to 128 plus its number, and reads nothing as 128", () => {
  assert.equal(exitStatus(EXIT_CODE, null), EXIT_CODE);
  assert.equal(exitStatus(null, "SIGTERM"), SIGTERM_STATUS);
  assert.equal(exitStatus(null, null), SHELL_SIGNAL_BASE);
});

await test("stripTrailingNewlines and linesOf drop trailing newlines and empty lines", () => {
  assert.equal(stripTrailingNewlines("a\nb\n\n"), "a\nb");
  assert.deepEqual(linesOf("a\n\nb\n"), ["a", "b"]);
  assert.deepEqual(linesOf(""), []);
});

await test("captureSync returns the status, stdout, and stderr of a program", () => {
  const run = captureSync(process.execPath, [
    "-e",
    `process.stdout.write('out'); process.stderr.write('err'); process.exitCode = ${EXIT_CODE}`,
  ]);
  assert.deepEqual(run, { status: EXIT_CODE, stderr: "err", stdout: "out" });
});

await test("captureSync sends its input on standard input", () => {
  const run = captureSync(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { input: "echoed" });
  assert.equal(run.stdout, "echoed");
});

await test("captureSync reports a missing program as 127 with a reason", () => {
  const run = captureSync(path.join(dir, "no-such-program"), []);
  assert.equal(run.status, NOT_FOUND);
  assert.ok(run.stderr.includes("command not found"), run.stderr);
});

await test("captureSync reports a program that is not executable as 126", () => {
  const run = captureSync(plainFile, []);
  assert.equal(run.status, NOT_EXECUTABLE);
  assert.ok(run.stderr.includes(plainFile), run.stderr);
});

await test("captureSync reports a signal as 128 plus its number", () => {
  const run = captureSync(process.execPath, ["-e", "process.kill(process.pid, 'SIGTERM')"]);
  assert.equal(run.status, SIGTERM_STATUS);
});

await test("capture (async) returns the status, stdout, and stderr of a program", async () => {
  const run = await capture(process.execPath, [
    "-e",
    `process.stdout.write('out'); process.stderr.write('err'); process.exitCode = ${EXIT_CODE}`,
  ]);
  assert.deepEqual(run, { status: EXIT_CODE, stderr: "err", stdout: "out" });
});

await test("capture (async) sends its input and tolerates a child that exits without reading it", async () => {
  const echoed = await capture(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { input: "echoed" });
  assert.equal(echoed.stdout, "echoed");
  const early = await capture(process.execPath, ["-e", "process.exitCode = 0"], { input: "x".repeat(LARGE_INPUT) });
  assert.equal(early.status, 0);
});

await test("capture (async) reports a missing program as 127 and a non-executable one as 126", async () => {
  const missing = await capture(path.join(dir, "no-such-program"), []);
  assert.equal(missing.status, NOT_FOUND);
  assert.ok(missing.stderr.includes("command not found"), missing.stderr);
  const plain = await capture(plainFile, []);
  assert.equal(plain.status, NOT_EXECUTABLE);
});

await test("capture (async) reports a signal as 128 plus its number", async () => {
  const run = await capture(process.execPath, ["-e", "process.kill(process.pid, 'SIGTERM')"]);
  assert.equal(run.status, SIGTERM_STATUS);
});

await test("inheritSync returns the status of a program and lets it write to this process", async () => {
  assert.equal(inheritSync(process.execPath, ["-e", `process.exitCode = ${EXIT_CODE}`]), EXIT_CODE);
});

await test("inheritSync reports a missing or non-executable program on standard error", () => {
  /** @type {string[]} */
  const written = [];
  const original = stdio.err;
  stdio.err = (text) => {
    written.push(text);
  };
  try {
    assert.equal(inheritSync(path.join(dir, "no-such-program"), []), NOT_FOUND);
    assert.equal(inheritSync(plainFile, []), NOT_EXECUTABLE);
  } finally {
    stdio.err = original;
  }
  assert.equal(written.length, EXPECTED_WRITES);
  assert.ok(written.join("").includes("command not found"), written.join(""));
});

await test("inheritSync returns a signal as 128 plus its number", () => {
  assert.equal(inheritSync(process.execPath, ["-e", "process.kill(process.pid, 'SIGTERM')"]), SIGTERM_STATUS);
});

await test("the stream writers write text to the process streams", () => {
  stdio.out("");
  stdio.err("");
});

rmSync(dir, { force: true, recursive: true });
