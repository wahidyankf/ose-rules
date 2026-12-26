// Tests for the Git fixture helper: each fixture sees no GIT_ selector of the caller's and no global configuration,
// and a
// failed setup leaves no directory it created.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { initRepository, isolatedGitEnv, runGit } from "./git-fixture.mjs";

/** The mode a fixture script takes, owner-executable and readable by others. */
const EXECUTABLE = 0o755;
const runRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "git-fixture-test-")));
process.on("exit", () => {
  rmSync(runRoot, { force: true, recursive: true });
});

await test("the isolated environment removes every GIT_ variable and switches global configuration off", () => {
  process.env.GIT_DIR_PROBE_FOR_TEST = "x";
  try {
    const env = isolatedGitEnv({ EXTRA: "1" });
    assert.equal(env.GIT_DIR_PROBE_FOR_TEST, undefined);
    assert.equal(env.GIT_CONFIG_GLOBAL, "/dev/null");
    assert.equal(env.GIT_CONFIG_NOSYSTEM, "1");
    assert.equal(env.GIT_CONFIG_SYSTEM, "/dev/null");
    assert.equal(env.EXTRA, "1");
  } finally {
    Reflect.deleteProperty(process.env, "GIT_DIR_PROBE_FOR_TEST");
  }
});

await test("an isolated run reports Git's status and output", () => {
  const repo = path.join(runRoot, "status");
  initRepository(repo, { ceiling: runRoot });
  const run = runGit(["-C", repo, "rev-parse", "--is-inside-work-tree"]);
  assert.equal(run.status, 0);
  assert.equal(run.stdout.trim(), "true");
  assert.equal(runGit(["--version"], { cwd: runRoot }).status, 0);
});

await test("a bare repository is created with no template and no ceiling", () => {
  const bare = path.join(runRoot, "bare.git");
  initRepository(bare, { bare: true });
  assert.equal(existsSync(path.join(bare, "HEAD")), true);
});

await test("a directory that already exists is initialized and kept when Git fails", () => {
  const existing = path.join(runRoot, "existing");
  mkdirSync(existing);
  const fakeBin = path.join(runRoot, "failing-bin");
  mkdirSync(fakeBin);
  writeFileSync(path.join(fakeBin, "git"), "#!/bin/sh\necho 'failing git' >&2\nexit 1\n");
  chmodSync(path.join(fakeBin, "git"), EXECUTABLE);
  assert.throws(() => initRepository(existing, { env: { PATH: fakeBin } }), /git init failed/u);
  assert.equal(existsSync(existing), true);
});

await test("a directory the call created is removed again when Git fails", () => {
  const created = path.join(runRoot, "created");
  const fakeBin = path.join(runRoot, "failing-bin-2");
  mkdirSync(fakeBin);
  writeFileSync(path.join(fakeBin, "git"), "#!/bin/sh\nexit 1\n");
  chmodSync(path.join(fakeBin, "git"), EXECUTABLE);
  assert.throws(() => initRepository(created, { env: { PATH: fakeBin } }), /git init failed/u);
  assert.equal(existsSync(created), false);
});
