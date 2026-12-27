// The shared scan primitives: how a program that cannot start, or that a signal ends, reads as a status, and how a
// command is found on PATH.
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { bufferOf, exitStatus, hasCommand, newScope, run } from "./scan.mjs";
import { isolatedEnv, tempDir } from "./test-harness.mjs";

const EXIT_CLEAN = 0;
const EXIT_NOT_EXECUTABLE = 126;
const EXIT_NOT_FOUND = 127;
const EXIT_SIGNAL_KILL = 137;
const SIGNAL_BASE = 128;
const MODE_READ_ONLY = 0o644;
const MODE_EXECUTABLE = 0o755;

await test("a program that is not on the system reads as status 127 and says it is not found", async (t) => {
  const dir = tempDir(t);
  const command = path.join(dir, "no-such-program");
  const reply = await run(newScope({ cwd: dir, env: isolatedEnv() }), command, []);
  assert.equal(reply.status, EXIT_NOT_FOUND);
  assert.equal(reply.stderr.toString("latin1"), `${command}: command not found\n`);
});

await test("a program that is not executable reads as status 126 and names the permission failure", async (t) => {
  const dir = tempDir(t);
  const command = path.join(dir, "tool");
  writeFileSync(command, "not a program\n");
  chmodSync(command, MODE_READ_ONLY);
  const reply = await run(newScope({ cwd: dir, env: isolatedEnv() }), command, []);
  assert.equal(reply.status, EXIT_NOT_EXECUTABLE);
  assert.match(reply.stderr.toString("latin1"), /EACCES/u);
});

await test("a child that a signal ends reads as 128 plus the signal number", async (t) => {
  const dir = tempDir(t);
  const reply = await run(newScope({ cwd: dir, env: isolatedEnv() }), "sh", ["-c", "kill -9 $$"]);
  assert.equal(reply.status, EXIT_SIGNAL_KILL);
});

await test("a command is found on PATH only where an executable of that name sits", (t) => {
  const dir = tempDir(t);
  const tool = path.join(dir, "zz-scan-tool");
  writeFileSync(tool, "#!/bin/sh\n");
  chmodSync(tool, MODE_EXECUTABLE);
  assert.equal(hasCommand("zz-scan-tool", isolatedEnv({ PATH: dir })), true);
  assert.equal(hasCommand("zz-scan-tool", isolatedEnv({ PATH: `:${dir}` })), true);
  assert.equal(hasCommand("zz-scan-tool", isolatedEnv({ PATH: `:${path.join(dir, "absent")}` })), false);
  assert.equal(hasCommand("zz-scan-tool", isolatedEnv({ PATH: undefined })), false);
});

await test("a child that reports neither an exit status nor a signal reads as 128, the signal base", () => {
  assert.equal(exitStatus(null, null), SIGNAL_BASE);
  assert.equal(exitStatus(EXIT_CLEAN, null), EXIT_CLEAN);
});

await test("a chunk a child wrote is kept as its bytes, and a text chunk is encoded as UTF-8", () => {
  const bytes = Buffer.from("kept");
  assert.equal(bufferOf(bytes), bytes);
  assert.deepEqual(bufferOf("text"), Buffer.from("text"));
});
