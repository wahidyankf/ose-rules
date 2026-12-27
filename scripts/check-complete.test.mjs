import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, runEntry as runEntryProcess, withScratch } from "./lib/entry-run.mjs";
import { runCompleteGate } from "./lib/check-complete.mjs";

const root = path.resolve(import.meta.dirname, "..");
const ENTRY = "scripts/check-complete.mjs";
const EXIT_USAGE = 2;
const EXIT_GATE_STUB = 7;
const EXIT_OTHER = 9;
const EXIT_GIT = 3;
const EXIT_REV_PARSE = 4;
/** @typedef {{ status: number, stderr: string, stdout: string }} Reply */
/** @type {Reply} */
const EMPTY_REPLY = { status: EXIT_OTHER, stderr: "", stdout: "" };
const MODE_EXECUTABLE = 0o755;
// The rhino double records its arguments and exits with the status the test sets through the environment.
const RHINO_STUB = [
  'const fs = require("node:fs");',
  'fs.writeFileSync("rhino-args.json", JSON.stringify(process.argv.slice(2)));',
  "process.exitCode = Number(process.env.STUB_RHINO_STATUS ?? 0);",
  "",
].join("\n");

/**
 * Finds an executable on PATH, as the shell resolves a bare command name.
 * @param {string} name
 * @returns {string}
 */
function realCommand(name) {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here; keep looking.
    }
  }
  throw new Error(`${name} is not on PATH`);
}

const REAL_GIT = realCommand("git");

/**
 * The environment of a test child: Git's selector variables and global config are removed.
 * @param {Record<string, string>} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
function isolatedEnv(extra = {}) {
  const selectors = execFileSync(REAL_GIT, ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !selectors.includes(name)));
  return {
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_SYSTEM: os.devNull,
    ...env,
    ...extra,
  };
}

/**
 * Builds a repository with the entry, its library, and a rhino double.
 * @param {string} dir
 * @returns {string}
 */
function fixtureRepo(dir) {
  const repo = path.join(dir, "repo");
  mkdirSync(path.join(repo, "scripts"), { recursive: true });
  copyFileSync(path.join(root, ENTRY), path.join(repo, ENTRY));
  cpSync(path.join(root, "scripts/lib"), path.join(repo, "scripts/lib"), { recursive: true });
  writeFileSync(path.join(repo, "rhino"), `#!${process.execPath}\n${RHINO_STUB}`);
  chmodSync(path.join(repo, "rhino"), MODE_EXECUTABLE);
  execFileSync(REAL_GIT, ["init", "-q", repo], { env: isolatedEnv() });
  return repo;
}

/**
 * Commits one more change in a fixture repository and returns the commit's SHA.
 * @param {string} repo
 * @param {string} message
 * @returns {string}
 */
function commit(repo, message) {
  writeFileSync(path.join(repo, "change.txt"), `${message}\n`);
  const config = ["-c", "user.name=test", "-c", "user.email=test@example.invalid"];
  execFileSync(REAL_GIT, ["add", "-A"], { cwd: repo, env: isolatedEnv() });
  execFileSync(REAL_GIT, [...config, "commit", "-q", "-m", message], { cwd: repo, env: isolatedEnv() });
  return execFileSync(REAL_GIT, ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8", env: isolatedEnv() }).trim();
}

/**
 * Points origin/main at a commit in a fixture repository.
 * @param {string} repo
 * @param {string} sha
 */
function setOrigin(repo, sha) {
  execFileSync(REAL_GIT, ["update-ref", "refs/remotes/origin/main", sha], { cwd: repo, env: isolatedEnv() });
}

/**
 * Runs the entry in a fixture repository.
 * @param {string} repo
 * @param {Record<string, string>} [extra]
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function runEntry(repo, extra = {}) {
  return spawnSync(process.execPath, [ENTRY], { cwd: repo, encoding: "utf8", env: isolatedEnv(extra) });
}

/**
 * Runs a case in a fresh fixture, then removes the fixture.
 * @param {(repo: string) => void} body
 */
function withFixture(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "check-complete-"));
  try {
    body(fixtureRepo(dir));
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

/**
 * Collects what a run writes to each stream.
 * @returns {{ err: string[], io: { err: (text: string) => void, out: (text: string) => void }, out: string[] }}
 */
function collector() {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  return {
    err,
    io: {
      err: (text) => {
        err.push(text);
      },
      out: (text) => {
        out.push(text);
      },
    },
    out,
  };
}

await test("a range with no commit since origin/main is refused with exit 2", () => {
  withFixture((repo) => {
    setOrigin(repo, commit(repo, "first"));
    const run = runEntry(repo);
    assert.equal(run.status, EXIT_USAGE, run.stderr);
    assert.ok(run.stderr.includes("no commit since origin/main to gate"), run.stderr);
  });
});

await test("a commit ahead hands the base and head to the gate and passes its status", () => {
  withFixture((repo) => {
    const base = commit(repo, "first");
    setOrigin(repo, base);
    const head = commit(repo, "second");
    const run = runEntry(repo, { STUB_RHINO_STATUS: String(EXIT_GATE_STUB) });
    assert.equal(run.status, EXIT_GATE_STUB, run.stderr);
    /** @type {unknown} */
    const recorded = JSON.parse(readFileSync(path.join(repo, "rhino-args.json"), "utf8"));
    assert.deepEqual(recorded, ["gate", "run", "--surface", "pull-request", "--base", base, "--head", head]);
  });
});

await test("a missing origin/main is refused, not passed", () => {
  withFixture((repo) => {
    commit(repo, "first");
    commit(repo, "second");
    const run = runEntry(repo);
    assert.notEqual(run.status, 0, "the check passed");
    assert.notEqual(run.stderr, "");
  });
});

await test("an exported Git directory does not redirect the gate", () => {
  withFixture((repo) => {
    setOrigin(repo, commit(repo, "first"));
    commit(repo, "second");
    const run = runEntry(repo, { GIT_DIR: path.join(repo, "does-not-exist"), STUB_RHINO_STATUS: "0" });
    assert.equal(run.status, 0, run.stderr);
  });
});

await test("a failed merge-base reports its own status", () => {
  const sink = collector();
  const status = runCompleteGate({
    commands: {
      captureSync: () => ({ status: EXIT_GIT, stderr: "merge-base failed\n", stdout: "" }),
      inheritSync: () => 0,
    },
    env: {},
    io: sink.io,
    root: "/unused",
  });
  assert.equal(status, EXIT_GIT);
  assert.deepEqual(sink.err, ["merge-base failed\n"]);
});

await test("a failed rev-parse reports its own status", () => {
  const sink = collector();
  /** @type {Reply[]} */
  const replies = [
    { status: 0, stderr: "", stdout: "aaa\n" },
    { status: EXIT_REV_PARSE, stderr: "rev-parse failed\n", stdout: "" },
  ];
  const status = runCompleteGate({
    commands: { captureSync: () => replies.shift() ?? EMPTY_REPLY, inheritSync: () => 0 },
    env: {},
    io: sink.io,
    root: "/unused",
  });
  assert.equal(status, EXIT_REV_PARSE);
  assert.deepEqual(sink.err, ["", "rev-parse failed\n"]);
});

await test("an equal base and head is refused with exit 2 and a reason", () => {
  const sink = collector();
  const status = runCompleteGate({
    commands: { captureSync: () => ({ status: 0, stderr: "", stdout: "same\n" }), inheritSync: () => 0 },
    env: {},
    io: sink.io,
    root: "/unused",
  });
  assert.equal(status, EXIT_USAGE);
  assert.ok(sink.err.join("").includes("no commit since origin/main to gate"));
});

await test("the gate receives the Git variables scrubbed and the status it returns", () => {
  const sink = collector();
  /** @type {Array<{ args: readonly string[], command: string, cwd?: string, env?: NodeJS.ProcessEnv }>} */
  const calls = [];
  /** @type {Reply[]} */
  const replies = [
    { status: 0, stderr: "", stdout: "base1\n" },
    { status: 0, stderr: "", stdout: "head1\n" },
  ];
  /** @type {Parameters<typeof runCompleteGate>[0]["commands"]} */
  const commands = {
    captureSync: (command, args, options) => {
      calls.push({ args, command, env: options?.env });
      return replies.shift() ?? EMPTY_REPLY;
    },
    inheritSync: (command, args, options) => {
      calls.push({ args, command, cwd: options?.cwd, env: options?.env });
      return EXIT_OTHER;
    },
  };
  const status = runCompleteGate({
    commands,
    env: { GIT_DIR: "/elsewhere", GIT_INDEX_FILE: "/elsewhere/index", PATH: "/bin" },
    io: sink.io,
    root: "/checkout",
  });
  assert.equal(status, EXIT_OTHER);
  const [first, , third] = calls;
  assert.ok(first !== undefined && third !== undefined, "three calls were expected");
  assert.deepEqual(first.args, ["merge-base", "origin/main", "HEAD"]);
  assert.equal(first.env?.GIT_DIR, undefined);
  assert.equal(first.env?.GIT_INDEX_FILE, undefined);
  assert.equal(first.env?.PATH, "/bin");
  assert.equal(third.command, path.join("/checkout", "rhino"));
  assert.deepEqual(third.args, ["gate", "run", "--surface", "pull-request", "--base", "base1", "--head", "head1"]);
  assert.equal(third.cwd, "/checkout");
});

/**
 * Writes a git stand-in whose merge-base answer is the given shell lines. Every other call runs the real git by its
 * absolute path, so the stand-in never calls itself.
 * @param {string} dir
 * @param {string} mergeBase - the shell lines that answer the merge-base call
 * @returns {string} the directory to put first on PATH
 */
function gitStandIn(dir, mergeBase) {
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const script = `#!/bin/sh
if [ "$1" = merge-base ]; then
${mergeBase}
fi
exec ${REAL_GIT} "$@"
`;
  writeFileSync(path.join(bin, "git"), script, { mode: MODE_EXECUTABLE });
  return bin;
}

await test("the entry exits with the status of a failed merge-base, through its own process", () => {
  withScratch((dir) => {
    const shell = ["  echo 'fatal: stand-in merge-base failure' >&2", `  exit ${EXIT_GIT}`].join("\n");
    const run = runEntryProcess(ENTRY, { env: hermeticEnv(dir, { PATH: gitStandIn(dir, shell) }) });
    assert.equal(run.status, EXIT_GIT);
    assert.match(run.stderr, /stand-in merge-base failure/u);
  });
});

await test("the entry refuses a change with no commit since origin/main, through its own process", () => {
  withScratch((dir) => {
    const bin = gitStandIn(dir, `  exec ${REAL_GIT} rev-parse HEAD`);
    const run = runEntryProcess(ENTRY, { env: hermeticEnv(dir, { PATH: bin }) });
    assert.equal(run.status, EXIT_USAGE);
    assert.match(run.stderr, /no commit since origin\/main to gate/u);
  });
});
