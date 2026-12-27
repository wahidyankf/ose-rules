import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, constants, copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, runEntry as runEntryProcess, withScratch } from "./lib/entry-run.mjs";
import { runTrackedPathGuard, signalHandler } from "./lib/tracked-paths.mjs";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const ENTRY = "scripts/check-tracked-paths.mjs";
const EXIT_REFUSED = 1;
const FAIL_INDEX = 3;
const FAIL_TRACKED = 4;
const FAIL_LISTED = 6;
const FAIL_REMOVED = 7;
const FAIL_INIT = 8;
const FAIL_VALIDATE = 9;
const OUTPUT_PREVIEW = 300;
const SHELL_SIGNAL_BASE = 128;
// The statuses the shell test expected for each signal, which the signal exit must still produce for a shell.
const OLD_SHELL_STATUS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
// Paths the guard must refuse. Each is committed alone, with nothing staged, in its own case.
const FORBIDDEN = [
  ".env",
  "apps/web/.env.production",
  "apps/web/.env.example.local",
  "apps/.env.example/.env",
  "repo-config.local.yml",
  "nested/agent-context.local.yml",
  ".claude/agents/a.md",
  ".codex/agents/a.toml",
  ".opencode/agents/a.md",
  ".commandcode/agents/a.md",
  ".pi/agents/a.md",
  ".agents/agents/a/AGENT.md",
  "secrets/token",
  "apps/web/secrets/key",
  "credentials/key",
  "apps/web/credentials/deep/key",
  "secrets/.env.example",
  "apps/web/credentials/.env.example",
  "Secrets/.env.example",
  "apps/web/CREDENTIALS/.env.example",
  "hippo.local.json",
  "tools/hippo.local.json",
  ".claude/settings.local.json",
  "apps/web/.claude/settings.local.json",
  ".commandcode/taste/taste.md",
  ".serena/memories/note.md",
  ".serena/cache/index",
  ".serena/project.local.yml",
  ".rhino-adapter-transaction-1/a.md",
  "nested/.rhino-adapter-transaction-1/a.md",
  ".commandcode/settings.local.json",
  "apps/web/.commandcode/settings.local.json",
  "apps/web/.commandcode/taste/taste.md",
  "apps/web/.serena/memories/note.md",
];
// A preload that stands in for what can happen while the guard copies the index. The mode is set per run: noop
// skips the copy, and signal:NAME sends that signal to the guard right after the copy.
const PRELOAD = [
  'import fs from "node:fs";',
  "const copy = fs.copyFileSync;",
  'const mode = process.env.TRACKED_PATHS_TEST_COPY ?? "";',
  "fs.copyFileSync = (...args) => {",
  '  if (mode === "noop") {',
  "    return;",
  "  }",
  "  copy(...args);",
  '  if (mode.startsWith("signal:")) {',
  '    process.kill(process.pid, mode.slice("signal:".length));',
  "  }",
  "};",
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
const WORK = mkdtempSync(path.join(os.tmpdir(), "tracked-paths-test-"));
const PRELOAD_URL = pathToFileURL(path.join(WORK, "preload.mjs")).href;
writeFileSync(path.join(WORK, "preload.mjs"), PRELOAD);
const fixture = path.join(WORK, "repo");
const linked = path.join(WORK, "linked");
const otherIndex = path.join(WORK, "other-index");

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
 * Runs git in a directory with the identity and excludes the shell test used.
 * @param {string} dir
 * @param {string[]} args
 * @param {Record<string, string>} [extra]
 * @returns {string}
 */
function git(dir, args, extra = {}) {
  const config = ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.excludesFile=/dev/null"];
  return execFileSync(REAL_GIT, [...config, ...args], { cwd: dir, encoding: "utf8", env: isolatedEnv(extra) });
}

/**
 * Creates synthetic files in the fixture.
 * @param {string[]} paths
 */
function put(paths) {
  for (const rel of paths) {
    mkdirSync(path.dirname(path.join(fixture, rel)), { recursive: true });
    writeFileSync(path.join(fixture, rel), "synthetic\n");
  }
}

/** Starts a fresh fixture repository holding the guard, its library, the policy, and the rhino wrapper. */
function reset() {
  rmSync(fixture, { force: true, recursive: true });
  rmSync(linked, { force: true, recursive: true });
  mkdirSync(path.join(fixture, "scripts"), { recursive: true });
  cpSync(path.join(root, "scripts/lib"), path.join(fixture, "scripts/lib"), { recursive: true });
  copyFileSync(path.join(root, ENTRY), path.join(fixture, ENTRY));
  for (const name of ["repo-config.yml", "rhino", "rhino.lock"]) {
    copyFileSync(path.join(root, name), path.join(fixture, name));
  }
  execFileSync(REAL_GIT, ["init", "-q", fixture], { env: isolatedEnv() });
  put(["README.md"]);
  git(fixture, ["add", "-A"]);
  git(fixture, ["commit", "-q", "-m", "fixture"]);
}

/** @param {string[]} paths */
function stage(paths) {
  put(paths);
  git(fixture, ["add", "-f", "--", ...paths]);
}

/** @param {string[]} paths */
function commitPaths(paths) {
  stage(paths);
  git(fixture, ["commit", "-q", "-m", "paths"]);
}

/**
 * Runs the guard from a directory, with a copy mode and extra environment.
 * @param {string} dir
 * @param {Record<string, string>} [extra]
 * @returns {{ status: number | null, signal: string | null, output: string }}
 */
function runGuard(dir = fixture, extra = {}) {
  const run = spawnSync(process.execPath, ["--import", PRELOAD_URL, ENTRY], {
    cwd: dir,
    encoding: "utf8",
    env: isolatedEnv(extra),
  });
  return { output: run.stdout + run.stderr, signal: run.signal, status: run.status };
}

/**
 * Declares a case that the guard allows.
 * @param {string} title
 * @param {() => void} setup
 */
async function allowed(title, setup) {
  await test(title, () => {
    reset();
    setup();
    const run = runGuard();
    assert.equal(run.status, 0, `refused with ${run.status}: ${run.output.slice(0, OUTPUT_PREVIEW)}`);
  });
}

/**
 * Declares a case that the guard refuses with exit 1 and names the path.
 * @param {string} title
 * @param {() => void} setup
 * @param {string} forbidden
 */
async function refused(title, setup, forbidden) {
  await test(title, () => {
    reset();
    setup();
    const run = runGuard();
    assert.equal(run.status, EXIT_REFUSED, `exit ${run.status}, expected 1`);
    assert.ok(run.output.includes(forbidden), `the finding does not name ${forbidden}: ${run.output}`);
  });
}

await allowed("a clean tree is allowed", () => {
  // Nothing to change in this fixture.
});
await allowed("tracked example templates are allowed, at the root and beside a consumer", () =>
  commitPaths([".env.example", "apps/web/.env.example", "repo-config.local.example.yml", "hippo.local.json.example"])
);
await allowed("tracked tool configuration beside machine-local tool files is allowed", () =>
  commitPaths([".serena/project.yml", ".serena/README.md", ".commandcode/settings.json", ".claude/settings.json"])
);
await allowed("ordinary files whose names only mention a protected folder are allowed", () =>
  commitPaths(["docs/secrets.md", "src/credentials.go"])
);
await Promise.all(
  FORBIDDEN.map((forbidden) =>
    refused(`${forbidden} committed with nothing staged is refused`, () => commitPaths([forbidden]), forbidden)
  )
);
await refused("a forced add before its commit is refused", () => stage([".env"]), ".env");
await refused(
  "a forced add of the local resource policy before its commit is refused",
  () => stage(["hippo.local.json"]),
  "hippo.local.json"
);
await allowed("a staged removal of a tracked forbidden path is allowed", () => {
  commitPaths([".env"]);
  git(fixture, ["rm", "-q", "--cached", ".env"]);
});

/** Stages a forbidden path into a second index that only a Git variable names. */
function stageIntoOtherIndex() {
  reset();
  copyFileSync(path.join(fixture, ".git/index"), otherIndex);
  put([".env"]);
  git(fixture, ["add", "-f", ".env"], { GIT_INDEX_FILE: otherIndex });
}

await test("the default index without the path is allowed", () => {
  stageIntoOtherIndex();
  const run = runGuard();
  assert.equal(run.status, 0, run.output);
});

await test("the index that Git names is refused", () => {
  stageIntoOtherIndex();
  const run = runGuard(fixture, { GIT_INDEX_FILE: otherIndex });
  assert.equal(run.status, EXIT_REFUSED, run.output);
  assert.ok(run.output.includes(".env"), run.output);
});

await test("a hook environment that names the Git directory is refused", () => {
  reset();
  stage([".env"]);
  const run = runGuard(fixture, { GIT_DIR: path.join(fixture, ".git"), GIT_WORK_TREE: fixture });
  assert.equal(run.status, EXIT_REFUSED, run.output);
  assert.ok(run.output.includes(".env"), run.output);
});

await test("a linked worktree is refused", () => {
  reset();
  commitPaths([".env"]);
  git(fixture, ["worktree", "add", "-q", linked, "-b", "linked"]);
  const run = spawnSync(process.execPath, ["--import", PRELOAD_URL, ENTRY], {
    cwd: linked,
    encoding: "utf8",
    env: isolatedEnv(),
  });
  assert.equal(run.status, EXIT_REFUSED, run.stdout + run.stderr);
  assert.ok((run.stdout + run.stderr).includes(".env"), run.stdout + run.stderr);
});

await test("an unreadable index is refused", () => {
  reset();
  writeFileSync(path.join(fixture, ".git/index"), "not an index\n");
  const run = runGuard();
  assert.notEqual(run.status, 0, "an unreadable index passes");
});

/**
 * Declares the case that a signal ends the run by that signal.
 * @param {"SIGHUP" | "SIGINT" | "SIGTERM"} signal
 * @returns {Promise<void>}
 */
function signalCase(signal) {
  return test(`${signal} during the check ends the run by that signal`, () => {
    reset();
    commitPaths([".pi/agents/a.md"]);
    const run = runGuard(fixture, { TRACKED_PATHS_TEST_COPY: `signal:${signal}` });
    assert.equal(run.signal, signal, run.output);
    assert.equal(SHELL_SIGNAL_BASE + os.constants.signals[signal], OLD_SHELL_STATUS[signal]);
  });
}

/** @type {Array<"SIGHUP" | "SIGINT" | "SIGTERM">} */
const SIGNAL_NAMES = ["SIGHUP", "SIGINT", "SIGTERM"];
await Promise.all(SIGNAL_NAMES.map((signal) => signalCase(signal)));

await test("a check that judged no file of a non-empty index is refused", () => {
  reset();
  commitPaths([".pi/agents/a.md"]);
  const run = runGuard(fixture, { TRACKED_PATHS_TEST_COPY: "noop" });
  assert.equal(run.status, EXIT_REFUSED, run.output);
  assert.ok(run.output.includes("judged no file"), run.output);
});

await test("an unusable scratch directory is refused with exit 1", () => {
  reset();
  const run = spawnSync(process.execPath, ["--import", PRELOAD_URL, ENTRY], {
    cwd: fixture,
    encoding: "utf8",
    env: isolatedEnv({ TMPDIR: path.join(WORK, "does-not-exist") }),
  });
  assert.equal(run.status, EXIT_REFUSED, run.stdout + run.stderr);
  assert.ok(run.stderr.includes("cannot create a scratch directory"), run.stderr);
});

rmSync(WORK, { force: true, recursive: true });

/** @typedef {{ status: number, stderr: string, stdout: string }} Reply */

/**
 * Replies for the guard's Git commands. A missing reply answers with success and no output.
 * @param {Record<string, Reply>} replies
 * @returns {{ capture: (command: string, args: readonly string[]) => Promise<Reply> }}
 */
function scripted(replies) {
  const success = { status: 0, stderr: "", stdout: "" };
  /** @type {(name: string) => { status: number, stderr: string, stdout: string }} */
  const reply = (name) => replies[name] ?? success;
  return {
    capture: async (command, args) => {
      if (command.endsWith("rhino")) {
        return reply("validate");
      }
      if (args[0] === "rev-parse" && args[1] === "--git-path") {
        return reply("indexed");
      }
      if (args[0] === "rev-parse") {
        return reply("selectors");
      }
      if (args[0] === "ls-files" && args.includes("-z")) {
        return reply("listed");
      }
      if (args[0] === "ls-files") {
        return reply("tracked");
      }
      if (args[0] === "update-index") {
        return reply("removed");
      }
      if (args[0] === "init") {
        return reply("init");
      }
      return success;
    },
  };
}

/**
 * Runs the guard with scripted commands in a fresh root that holds an index file.
 * @param {Record<string, { status: number, stderr: string, stdout: string }>} replies
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 * @returns {Promise<{ status: number, out: string[], err: string[] }>}
 */
async function guardWith(replies, options = {}) {
  const base = mkdtempSync(path.join(os.tmpdir(), "tracked-paths-lib-"));
  try {
    writeFileSync(path.join(base, "index"), "index bytes\n");
    /** @type {string[]} */
    const out = [];
    /** @type {string[]} */
    const err = [];
    const status = await runTrackedPathGuard({
      commands: scripted(replies),
      env: options.env ?? { ...process.env, TMPDIR: base },
      io: { err: (text) => err.push(text), out: (text) => out.push(text) },
      root: base,
    });
    return { err, out, status };
  } finally {
    rmSync(base, { force: true, recursive: true });
  }
}

const INDEXED = { status: 0, stderr: "", stdout: "index\n" };
const TRACKED = { status: 0, stderr: "", stdout: "README.md\n" };
const JUDGED = { status: 0, stderr: "", stdout: "checked 3 files\n" };

await test("a guard whose index path cannot be read returns that status", async () => {
  const run = await guardWith({ indexed: { status: FAIL_INDEX, stderr: "bad\n", stdout: "" } });
  assert.equal(run.status, FAIL_INDEX);
  assert.deepEqual(run.err, ["bad\n"]);
});

await test("a guard whose tracked list cannot be read returns that status", async () => {
  const run = await guardWith({ indexed: INDEXED, tracked: { status: FAIL_TRACKED, stderr: "", stdout: "" } });
  assert.equal(run.status, FAIL_TRACKED);
});

await test("a guard without a usable scratch directory fails closed with exit 1", async () => {
  const run = await guardWith({ indexed: INDEXED, tracked: TRACKED }, { env: { TMPDIR: "/no/such/dir/here" } });
  assert.equal(run.status, 1);
  assert.ok(run.err.join("").includes("cannot create a scratch directory"), run.err.join(""));
});

await test("a guard whose index copy fails names the path and returns 1", async () => {
  const run = await guardWith({ indexed: { status: 0, stderr: "", stdout: "missing-index\n" }, tracked: TRACKED });
  assert.equal(run.status, 1);
  assert.ok(run.err.join("").includes("cp: cannot copy missing-index"), run.err.join(""));
});

await test("a guard whose selector listing fails still runs with the variables kept", async () => {
  const run = await guardWith({
    indexed: INDEXED,
    selectors: { status: 1, stderr: "", stdout: "" },
    tracked: TRACKED,
    validate: JUDGED,
  });
  assert.equal(run.status, 0, run.err.join(""));
});

await test("a guard whose listing or removal of the copy fails returns that status", async () => {
  const listingFails = await guardWith({
    indexed: INDEXED,
    listed: { status: FAIL_LISTED, stderr: "", stdout: "" },
    tracked: TRACKED,
  });
  assert.equal(listingFails.status, FAIL_LISTED);
  const removalFails = await guardWith({
    indexed: INDEXED,
    removed: { status: FAIL_REMOVED, stderr: "", stdout: "" },
    tracked: TRACKED,
  });
  assert.equal(removalFails.status, FAIL_REMOVED);
});

await test("a guard whose empty Git directory cannot be made returns that status", async () => {
  const run = await guardWith({
    indexed: INDEXED,
    init: { status: FAIL_INIT, stderr: "", stdout: "" },
    tracked: TRACKED,
  });
  assert.equal(run.status, FAIL_INIT);
});

await test("a guard whose env validation refuses reports the report and its status", async () => {
  const run = await guardWith({
    indexed: INDEXED,
    tracked: TRACKED,
    validate: { status: FAIL_VALIDATE, stderr: "refused\n", stdout: "report\n" },
  });
  assert.equal(run.status, FAIL_VALIDATE);
  assert.deepEqual(run.out, ["report\nrefused\n"]);
});

await test("a guard over an empty index passes without a count", async () => {
  const run = await guardWith({
    indexed: INDEXED,
    tracked: { status: 0, stderr: "", stdout: "" },
    validate: { status: 0, stderr: "", stdout: "no files\n" },
  });
  assert.equal(run.status, 0);
});

await test("a guard over a non-empty index that judged no file is refused", async () => {
  const run = await guardWith({
    indexed: INDEXED,
    tracked: TRACKED,
    validate: { status: 0, stderr: "", stdout: "no files\n" },
  });
  assert.equal(run.status, 1);
  assert.ok(run.err.join("").includes("judged no file"), run.err.join(""));
});

await test("the scratch parent is TMPDIR when set and not empty, and /tmp otherwise", async () => {
  const run = await guardWith({ indexed: INDEXED, tracked: TRACKED, validate: JUDGED }, { env: { TMPDIR: "" } });
  assert.equal(run.status, 0, run.err.join(""));
});

await test("a signal removes the scratch directory and re-raises the signal with its default action", () => {
  /** @type {unknown[]} */
  const calls = [];
  const handler = signalHandler(
    "SIGHUP",
    () => calls.push("cleanup"),
    (pid, signal) => calls.push([pid, signal])
  );
  handler();
  assert.deepEqual(calls, ["cleanup", [process.pid, "SIGHUP"]]);
});

await test("the entry passes the tracked-path guard over this checkout, through its own process", () => {
  withScratch((dir) => {
    const run = runEntryProcess("scripts/check-tracked-paths.mjs", { env: hermeticEnv(dir) });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
  });
});

const SIGNAL_DELIVERIES = 2;
const SIGNAL_TIMEOUT_MS = 10_000;
const SIGNAL_POLL_MS = 50;

await test(
  "the default signal handler runs its cleanup and passes the signal on to this process",
  { timeout: SIGNAL_TIMEOUT_MS },
  async () => {
    let cleaned = 0;
    const deliveries = [];
    const twice = new Promise((resolve) => {
      const counter = () => {
        deliveries.push("SIGCONT");
        if (deliveries.length === SIGNAL_DELIVERIES) {
          process.off("SIGCONT", counter);
          resolve(deliveries.length);
        }
      };
      process.on("SIGCONT", counter);
    });
    process.on(
      "SIGCONT",
      signalHandler("SIGCONT", () => {
        cleaned += 1;
      })
    );
    // The interval keeps the event loop alive until the signals arrive, so the wait is not abandoned.
    const keepAlive = setInterval(() => null, SIGNAL_POLL_MS);
    process.kill(process.pid, "SIGCONT");
    try {
      assert.equal(await twice, SIGNAL_DELIVERIES);
    } finally {
      clearInterval(keepAlive);
    }
    assert.equal(cleaned, 1);
  }
);
