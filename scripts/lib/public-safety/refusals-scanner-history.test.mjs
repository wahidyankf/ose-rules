import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { credentialScan } from "./credential.mjs";
import { addRangeHistory } from "./history.mjs";
import { newScope, refuseIfInterrupted, run, withInterruptWatch } from "./scan.mjs";
import { bootstrapScanner, verifyCachedScanner } from "./scanner.mjs";

const MODE_EXECUTABLE = 0o755;
const FAIL_STATUS = 42;
const HEX_ID = "0123456789abcdef0123456789abcdef01234567";
const ORPHAN_LABEL = "orphan";
const FIRST_BAD_ID = 2;
const SECOND_BAD_ID = 3;
const THIRD_BAD_ID = 4;
const SIGNAL_BASE = 128;
const SIGTERM_NUMBER = 15;
const NOT_FOUND_STATUS = 127;
const BINARY_PAYLOAD = Buffer.from([0, 1, 0, 1, 0]);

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

await test("a Git stand-in that cannot start, and a child killed by a signal, report their status", async (t) => {
  const dir = tempDir(t);
  const missing = await run(scopeIn(dir), "no-such-program-public-safety", []);
  assert.equal(missing.status, NOT_FOUND_STATUS);
  assert.match(missing.stderr.toString("latin1"), /command not found/u);
  const killed = await run(scopeIn(dir), process.execPath, ["-e", "process.kill(process.pid, 'SIGTERM')"]);
  assert.equal(killed.status, SIGNAL_BASE + SIGTERM_NUMBER);
});

await test("an interrupt watched during a step refuses the next step", async (t) => {
  const dir = tempDir(t);
  const scope = scopeIn(dir);
  await assert.rejects(
    withInterruptWatch(scope, async () => {
      process.emit("SIGTERM", "SIGTERM");
      await run(scope, "true", []);
    }),
    /interrupted before the scan completed/u
  );
  assert.throws(() => refuseIfInterrupted(scope), /interrupted/u);
});

await test("a scanner whose digest tool is missing, or whose cache cannot be created, refuses", async (t) => {
  const dir = tempDir(t);
  const emptyPath = path.join(dir, "no-tools");
  mkdirSync(emptyPath);
  const env = { PATH: emptyPath, PUBLIC_SAFETY_CACHE: path.join(dir, "cache") };
  const blocker = path.join(dir, "blocker");
  writeFileSync(blocker, "x");
  await assert.rejects(
    bootstrapScanner(scopeIn(dir, { PATH: emptyPath, PUBLIC_SAFETY_CACHE: path.join(blocker, "sub") }), dir, {
      dir: undefined,
    }),
    /cannot create the scanner cache/u
  );
  await assert.rejects(
    bootstrapScanner(scopeIn(dir, { HOME: undefined, PATH: emptyPath }), dir, { dir: undefined }),
    /HOME is not set/u
  );
  await assert.rejects(bootstrapScanner(scopeIn(dir, env), dir, { dir: undefined }), /cannot download/u);
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  writeStand(path.join(bin, "curl"), ["exit 0"]);
  await assert.rejects(
    bootstrapScanner(scopeIn(dir, { PATH: bin, PUBLIC_SAFETY_CACHE: path.join(dir, "cache2") }), dir, {
      dir: undefined,
    }),
    /cannot digest the downloaded scanner/u
  );
});

await test("a cached scanner that cannot be digested, or has no executable, refuses", async (t) => {
  const dir = tempDir(t);
  const bin = path.join(dir, "scanner");
  const stamp = path.join(dir, "scanner.sha256");
  writeFileSync(bin, "x");
  chmodSync(bin, 0);
  await assert.rejects(verifyCachedScanner(scopeIn(dir), bin, stamp), /holds no executable scanner/u);
  chmodSync(bin, MODE_EXECUTABLE);
  writeFileSync(stamp, "abc\n");
  await assert.rejects(
    verifyCachedScanner(scopeIn(dir, { PATH: path.join(dir, "none") }), bin, stamp),
    /cannot digest the cached scanner/u
  );
  symlinkSync(bin, path.join(dir, "linked"));
});

await test("a history of a binary, a rename, an orphan root commit, and a missing commit is screened or refused", async (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, "repo");
  mkdirSync(repo);
  /**
   * Runs Git in the fixture repository and returns its trimmed output.
   * @param {string[]} args
   * @returns {string}
   */
  const git = (args) =>
    execFileSync("git", ["-C", repo, ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();
  git(["init", "-q"]);
  git(["checkout", "-q", "--orphan", "other"]);
  git(["-c", "user.name=f", "-c", "user.email=f@e.invalid", "commit", "-q", "--allow-empty", "-m", "unrelated"]);
  const unrelated = git(["rev-parse", "HEAD"]);
  git(["checkout", "-q", "--orphan", ORPHAN_LABEL]);
  writeFileSync(path.join(repo, "bin.dat"), BINARY_PAYLOAD);
  writeFileSync(path.join(repo, "old.md"), "old\n");
  git(["add", "-A"]);
  git(["-c", "user.name=f", "-c", "user.email=f@e.invalid", "commit", "-q", "-m", "root"]);
  const root = git(["rev-parse", "HEAD"]);
  git(["mv", "old.md", "renamed.md"]);
  git(["-c", "user.name=f", "-c", "user.email=f@e.invalid", "commit", "-q", "-m", "rename"]);
  const head = git(["rev-parse", "HEAD"]);
  const lists = path.join(dir, "lists");
  mkdirSync(lists);
  const scope = scopeIn(repo);
  const history = await addRangeHistory(scope, lists, unrelated, head, 1);
  assert.equal(history.history, path.join(lists, "history"));
  assert.ok(history.files !== undefined && history.names !== undefined);
  assert.ok(root.length > 0);
  await assert.rejects(
    addRangeHistory(scope, lists, "fedcba9876543210fedcba9876543210fedcba98", head, FIRST_BAD_ID),
    /cannot list the range's commits/u
  );
  await assert.rejects(addRangeHistory(scope, lists, "xyz", head, SECOND_BAD_ID), /not a commit ID/u);
  await assert.rejects(addRangeHistory(scope, lists, HEX_ID, head, THIRD_BAD_ID), /cannot list the range's commits/u);
});

await test("a scanner that reports an unknown status, or a record that is not JSON, refuses the credential scan", async (t) => {
  const dir = tempDir(t);
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const scanner = path.join(bin, "scanner");
  writeStand(scanner, [`exit ${FAIL_STATUS}`]);
  const scope = scopeIn(dir, { PATH: process.env.PATH ?? "" });
  const ledger = { path: path.join(dir, "ledger.txt") };
  writeFileSync(ledger.path, "");
  const context = { inputs: [], ledger, scanner, scope, terms: [] };
  await assert.rejects(credentialScan(context, dir), /did not complete/u);
  writeStand(scanner, ["echo '{broken'", "exit 0"]);
  await assert.rejects(credentialScan(context, dir), /did not match the expected record shape/u);
});
