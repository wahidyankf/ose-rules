import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, runEntry as runEntryProcess, withScratch } from "./lib/entry-run.mjs";

const repo = path.resolve(import.meta.dirname, "..");
const work = realpathSync(mkdtempSync(path.join(os.tmpdir(), "generate-adapters-")));
const COMMAND_LINE = "./rhino harness adapters generate --local";
const BOUNDARY = `hippo run --class ephemeral --resource-tier standard --disk-path . -- ${COMMAND_LINE}`;
const MANUAL = `./hippo run --class ephemeral --resource-tier standard --disk-path . -- ${COMMAND_LINE}`;
const GENERATE_ENTRY = "scripts/generate-local-adapters.mjs";
const RUN_NODE = "scripts/run-node.sh";
const LIB_FILES = ["scripts/lib/generate-local-adapters.mjs", "scripts/lib/process.mjs"];
const TASK_STATE_FILES = ["scripts/task-state-due.mjs", "scripts/lib/task-state-due.mjs"];
const HAS_TYPESCRIPT = Boolean(process.features.typescript);
const EXECUTABLE = 0o755;
const STATUS_DEFERRED = 124;
const EXIT_CODE = 3;
const SHORT_BOUND = 2;
const SHORT_GRACE = 3;
const TIMED_LIMIT_MS = 10_000;
const SETTLE_MS = 1000;
const POLL_MS = 100;
const POLL_ATTEMPTS = 100;
const HALF_POLL_MS = 50;
const TRIPLE_POLL_MS = 300;
const PLUGIN_TICK_MS = 500;
const SESSION_WAIT_MS = 2500;
const PLUGIN_SETUP_LIMIT_MS = 500;
const TERM_WAIT_MS = 4500;
const DROPPED_RUNS = 2;
const EVENT_RUNS = 4;
const HOOK_TIMEOUT_MS = 120_000;
const TIMEOUT_NOTE = "Command failed";

process.on("exit", () => {
  rmSync(work, { force: true, recursive: true });
});

/**
 * The environment every child gets: Git selectors, the CI and boundary markers removed, and global Git config off.
 * @returns {NodeJS.ProcessEnv}
 */
function cleanEnvironment() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("GIT_") && name !== "CI" && name !== "HIPPO_SESSION"
    )
  );
  return { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: "/dev/null" };
}

const base = cleanEnvironment();
const STUB_LOG = path.join(work, "log");
const STUB_PIDS = path.join(work, "pids");
const root = path.join(work, "checkout");
const elsewhere = path.join(work, "elsewhere");
const SLOW = `#!/usr/bin/env bash
sleep 40 &
printf '%s\n%s\n' "$$" "$!" >"$STUB_PIDS"
trap 'printf "released\n" >>"$STUB_LOG"; kill "$!" 2>/dev/null; exit 143' TERM
wait
`;
const QUICK_HIPPO = `#!/usr/bin/env bash
printf 'hippo %s\n' "$*" >>"$STUB_LOG"
printf 'cwd %s\ngitdir %s\n' "$(pwd -P)" "\${GIT_DIR:-unset}" >>"$STUB_LOG"
echo "stub noise on stdout"
echo "stub noise on stderr" >&2
exit "\${STUB_STATUS:-0}"
`;
const QUICK_RHINO = `#!/usr/bin/env bash
printf 'rhino %s\n' "$*" >>"$STUB_LOG"
exit "\${STUB_STATUS:-0}"
`;
const BOUNDED_HARNESS = [
  'import path from "node:path";',
  'import { runGenerateLocalAdapters } from "./lib/generate-local-adapters.mjs";',
  "",
  "process.exitCode = await runGenerateLocalAdapters({",
  '  root: path.resolve(import.meta.dirname, ".."),',
  "  env: process.env,",
  `  bound: ${SHORT_BOUND},`,
  `  grace: ${SHORT_GRACE},`,
  "});",
  "",
].join("\n");

/**
 * Parses JSON text into a value that callers narrow before use.
 * @param {string} text
 * @returns {unknown}
 */
function parseUnknown(text) {
  /** @type {unknown} */
  const value = JSON.parse(text);
  return value;
}

/**
 * Tells whether a value is a plain object.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The items of a list value, or none when the value is not a list.
 * @param {unknown} value
 * @returns {unknown[]}
 */
function listOf(value) {
  /** @type {unknown[]} */
  const list = Array.isArray(value) ? value : [];
  return list;
}

/**
 * The commands a settings text registers for SessionStart.
 * @param {string} text
 * @returns {string[]}
 */
function sessionStartCommands(text) {
  const settings = parseUnknown(text);
  const hooks = isRecord(settings) ? settings.hooks : undefined;
  const entries = isRecord(hooks) ? listOf(hooks.SessionStart) : [];
  return entries
    .flatMap((entry) => (isRecord(entry) ? listOf(entry.hooks) : []))
    .flatMap((hook) => (isRecord(hook) && typeof hook.command === "string" ? [hook.command] : []));
}

/**
 * Copies a repository file into a fixture at the same relative path.
 * @param {string} directory
 * @param {string} relative
 */
function copyInto(directory, relative) {
  mkdirSync(path.dirname(path.join(directory, relative)), { recursive: true });
  copyFileSync(path.join(repo, relative), path.join(directory, relative));
}

/**
 * Writes an executable file.
 * @param {string} target
 * @param {string} body
 */
function writeExecutable(target, body) {
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, body);
  chmodSync(target, EXECUTABLE);
}

/**
 * The lines of the stub log.
 * @returns {string[]}
 */
function logLines() {
  return existsSync(STUB_LOG) ? readFileSync(STUB_LOG, "utf8").split("\n") : [];
}

/**
 * How many lines of the stub log say ran.
 * @returns {number}
 */
function ranCount() {
  return logLines().filter((line) => line === "ran").length;
}

/**
 * The process ids a stub recorded.
 * @returns {number[]}
 */
function recordedPids() {
  return existsSync(STUB_PIDS)
    ? readFileSync(STUB_PIDS, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map(Number)
    : [];
}

/**
 * Whether a process is still alive. A zombie counts as alive, as kill -0 reports it.
 * @param {number} pid
 * @returns {boolean}
 */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Asserts that no process a stub recorded is still running.
 * @param {string} name
 */
function assertGone(name) {
  assert.ok(recordedPids().length > 0, `${name}: no process was recorded`);
  assert.equal(recordedPids().filter((pid) => alive(pid)).length, 0, `${name}: a process was left behind`);
}

/**
 * Waits until a condition holds, polling at a fixed interval, for at most a number of attempts.
 * @param {() => boolean} done
 * @param {number} attempts
 * @returns {Promise<void>}
 */
async function pollUntil(done, attempts) {
  if (done() || attempts <= 0) {
    return;
  }
  await new Promise((resolve) => {
    setTimeout(resolve, POLL_MS);
  });
  return pollUntil(done, attempts - 1);
}

/**
 * Runs an entry from outside the checkout with environment additions, keeping its status and streams.
 * @param {Record<string, string>} [overrides]
 * @param {string} [entry]
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function runEntry(overrides = {}, entry = path.join(root, GENERATE_ENTRY)) {
  writeFileSync(STUB_LOG, "");
  return spawnSync(process.execPath, [entry], {
    cwd: elsewhere,
    encoding: "utf8",
    env: { ...base, STUB_LOG, ...overrides },
  });
}

/**
 * Exit 0 with nothing on either stream.
 * @param {string} name
 * @param {import("node:child_process").SpawnSyncReturns<string>} run
 */
function assertSilentSuccess(name, run) {
  assert.equal(run.status, 0, `${name}: exit ${run.status}, want 0`);
  assert.equal(run.stdout, "", `${name}: wrote to stdout`);
  assert.equal(run.stderr, "", `${name}: wrote to stderr`);
}

/**
 * Exit 0, nothing on stdout, and exactly one warning line that gives the manual command.
 * @param {string} name
 * @param {import("node:child_process").SpawnSyncReturns<string>} run
 * @param {string} [reason]
 */
function assertOneWarning(name, run, reason) {
  assert.equal(run.status, 0, `${name}: exit ${run.status}, want 0`);
  assert.equal(run.stdout, "", `${name}: wrote to stdout`);
  assert.equal(run.stderr.split("\n").length - 1, 1, `${name}: want exactly one stderr line`);
  assert.ok(run.stderr.startsWith("warning: "), `${name}: stderr is not a warning`);
  assert.ok(run.stderr.includes(`run: ${MANUAL}`), `${name}: the warning does not give the manual command`);
  if (reason !== undefined) {
    assert.ok(run.stderr.includes(`(${reason})`), `${name}: the warning does not give the reason ${reason}`);
  }
}

/**
 * Runs the bounded harness, which uses a shorter bound and grace than the entry.
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function runBounded() {
  writeFileSync(STUB_PIDS, "");
  return runEntry({ STUB_PIDS }, path.join(root, "scripts/bounded-generate.mjs"));
}

/** Builds the checkout the cases share: the entry, the library, the wrapper, and quick stubs. */
function buildCheckout() {
  mkdirSync(path.join(root, "scripts/lib"), { recursive: true });
  mkdirSync(elsewhere, { recursive: true });
  spawnSync("git", ["init", "-q", root], { env: base });
  for (const relative of [GENERATE_ENTRY, RUN_NODE, ...LIB_FILES]) {
    copyInto(root, relative);
  }
  writeExecutable(path.join(root, "hippo"), QUICK_HIPPO);
  writeExecutable(path.join(root, "rhino"), QUICK_RHINO);
  writeExecutable(path.join(root, "scripts/bounded-generate.mjs"), BOUNDED_HARNESS);
}
buildCheckout();
const quickStubs = { hippo: QUICK_HIPPO, rhino: QUICK_RHINO };

/**
 * Commits everything staged in a fixture repository, with a fixture identity and no hooks.
 * @param {string} primary
 * @param {string} message
 */
function commitFixture(primary, message) {
  const run = spawnSync(
    "git",
    [
      "-C",
      primary,
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "-q",
      "-m",
      message,
    ],
    { encoding: "utf8", env: base }
  );
  assert.equal(run.status, 0, `commit ${message}: ${run.stderr}`);
}

/**
 * The head commit of a fixture repository.
 * @param {string} primary
 * @returns {string}
 */
function headOf(primary) {
  return spawnSync("git", ["-C", primary, "rev-parse", "HEAD"], { encoding: "utf8", env: base }).stdout.trim();
}

const OPENCODE_PROGRAM = [
  "const { default: plugin } = await import(process.argv[1]);",
  'const { readFileSync } = await import("node:fs");',
  String.raw`const runs = () => readFileSync(process.env.STUB_LOG, "utf8").split("\n").filter((line) => line === "ran").length;`,
  "const until = async (count) => {",
  `  for (let i = 0; i < ${POLL_ATTEMPTS} && runs() < count; i += 1) await new Promise((resolve) => setTimeout(resolve, ${HALF_POLL_MS}));`,
  "  if (runs() !== count) throw new Error('want ' + count + ' run(s), saw ' + runs());",
  `  await new Promise((resolve) => setTimeout(resolve, ${TRIPLE_POLL_MS}));`,
  "};",
  "let filter;",
  "let created;",
  "const session = new Promise((resolve) => (created = resolve));",
  "const event = {",
  "  async *subscribe(options) {",
  "    filter = options;",
  "    await session;",
  '    yield { type: "session.created" };',
  "  },",
  "};",
  'if (plugin.id !== "generate-adapters") throw new Error("unexpected plugin id");',
  "await plugin.setup({ event });",
  "await until(1);",
  "created();",
  "await until(2);",
  'if (JSON.stringify(filter) !== JSON.stringify({ types: ["session.created"] })) throw new Error("wrong event filter");',
  "",
].join("\n");

await test("a successful run is silent and runs under one HIPPO boundary at the checkout root", () => {
  const run = runEntry();
  assertSilentSuccess("success", run);
  assert.ok(logLines().includes(BOUNDARY), "success: generation did not run under one HIPPO boundary");
  assert.ok(logLines().includes(`cwd ${root}`), "success: generation did not run at the checkout root");
});

await test("a deferred or failed generation writes one warning", () => {
  assertOneWarning(
    "deferred or failed generation",
    runEntry({ STUB_STATUS: String(STATUS_DEFERRED) }),
    "generation failed"
  );
});

await test("inside a Git hook the Git selectors are unset and the run is silent", () => {
  const run = runEntry({ GIT_DIR: elsewhere, GIT_INDEX_FILE: path.join(elsewhere, "index") });
  assertSilentSuccess("inside a Git hook", run);
  assert.ok(logLines().includes("gitdir unset"), "inside a Git hook: Git selectors reached generation");
});

await test("inside a boundary the stub runs directly, and no second boundary is opened", () => {
  const run = runEntry({ HIPPO_SESSION: "outer" });
  assertSilentSuccess("inside a boundary", run);
  assert.ok(logLines().includes(COMMAND_LINE.replace("./rhino", "rhino")), "inside a boundary: generation did not run");
  assert.ok(
    !logLines().some((line) => line.startsWith("hippo ")),
    "inside a boundary: a second HIPPO boundary was opened"
  );
});

await test("in CI nothing runs and the run is silent", () => {
  const run = runEntry({ CI: "true" });
  assertSilentSuccess("in CI", run);
  assert.equal(readFileSync(STUB_LOG, "utf8"), "", "in CI: generation ran");
});

await test("a missing wrapper writes one warning", () => {
  const saved = path.join(work, "hippo.saved");
  copyFileSync(path.join(root, "hippo"), saved);
  rmSync(path.join(root, "hippo"));
  try {
    assertOneWarning("missing wrapper", runEntry({}), "generation failed");
  } finally {
    copyFileSync(saved, path.join(root, "hippo"));
    chmodSync(path.join(root, "hippo"), EXECUTABLE);
  }
});

await test("admission never granted: the bounded run returns in time, says so once, and releases its run", () => {
  writeExecutable(path.join(root, "hippo"), SLOW);
  writeExecutable(path.join(root, "rhino"), SLOW);
  const started = Date.now();
  const run = runBounded();
  assert.ok(Date.now() - started <= TIMED_LIMIT_MS, "admission never granted: took too long");
  assertOneWarning("admission never granted", run, `gave up after ${SHORT_BOUND}s`);
  assert.ok(logLines().includes("released"), "admission never granted: the run was not told to release");
  assertGone("admission never granted");
});

await test("a stuck run inside a boundary is stopped with its children", () => {
  writeExecutable(
    path.join(root, "rhino"),
    `#!/usr/bin/env bash
sleep 40 &
printf '%s\n%s\n' "$$" "$!" >"$STUB_PIDS"
wait
`
  );
  const run = runEntry({ HIPPO_SESSION: "outer", STUB_PIDS }, path.join(root, "scripts/bounded-generate.mjs"));
  assertOneWarning("stuck run inside a boundary", run, `gave up after ${SHORT_BOUND}s`);
  assertGone("stuck run inside a boundary");
});

await test("a run that ignores TERM is never killed outright, and the caller is released anyway", () => {
  writeExecutable(
    path.join(root, "hippo"),
    `#!/usr/bin/env bash
trap "" TERM
sleep 40 &
printf '%s\n%s\n' "$$" "$!" >"$STUB_PIDS"
wait
`
  );
  const run = runBounded();
  assertOneWarning("a run ignoring TERM", run, `gave up after ${SHORT_BOUND}s`);
  assert.ok(
    recordedPids().some((pid) => alive(pid)),
    "a run ignoring TERM: it was killed outright"
  );
  for (const pid of recordedPids()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // The process already ended.
    }
  }
});

await test("a caller that is itself stopped takes the run down with it and writes one interrupted warning", async () => {
  writeExecutable(path.join(root, "hippo"), SLOW);
  writeFileSync(STUB_LOG, "");
  rmSync(STUB_PIDS, { force: true });
  const caller = spawn(process.execPath, [path.join(root, "scripts/bounded-generate.mjs")], {
    cwd: elsewhere,
    env: { ...base, STUB_LOG, STUB_PIDS },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  caller.stderr.setEncoding("utf8");
  caller.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  /** @type {Promise<number | null>} */
  const exited = new Promise((resolve) => {
    caller.on("exit", (code) => {
      resolve(code);
    });
  });
  await pollUntil(() => recordedPids().length > 0, POLL_ATTEMPTS);
  caller.kill("SIGTERM");
  const status = await exited;
  assert.equal(status, 0, "stopped caller: exit is not 0");
  assert.equal(stderr.split("\n").length - 1, 1, "stopped caller: want exactly one stderr line");
  assert.ok(stderr.includes("(interrupted)"), "stopped caller: the warning does not say interrupted");
  await new Promise((resolve) => {
    setTimeout(resolve, SETTLE_MS);
  });
  assertGone("stopped caller");
});

await test("every binding runs the generator: the husky hooks, the npm prepare step and the session starts", () => {
  const bound = path.join(work, "bound");
  for (const directory of [
    ".husky",
    ".claude",
    ".codex",
    ".commandcode",
    ".muse",
    ".pi/extensions",
    ".opencode/plugins",
  ]) {
    mkdirSync(path.join(bound, directory), { recursive: true });
  }
  mkdirSync(path.join(bound, "scripts/lib"), { recursive: true });
  spawnSync("git", ["init", "-q", bound], { env: base });
  for (const relative of [...TASK_STATE_FILES, ...LIB_FILES, RUN_NODE]) {
    copyInto(bound, relative);
  }
  writeExecutable(
    path.join(bound, GENERATE_ENTRY),
    'import { appendFileSync } from "node:fs";\nappendFileSync(process.env.STUB_LOG, "ran\\n");\n'
  );
  /** @type {Array<[string, string[]]>} */
  const hookRuns = [
    ["post-merge", ["0"]],
    ["post-checkout", ["old", "new", "1"]],
  ];
  for (const [name, args] of hookRuns) {
    writeFileSync(STUB_LOG, "");
    copyInto(bound, `.husky/${name}`);
    const run = spawnSync("sh", ["-e", `.husky/${name}`, ...args], {
      cwd: bound,
      encoding: "utf8",
      env: { ...base, STUB_LOG },
    });
    assert.equal(run.status, 0, `${name} ${args.join(" ")}: the hook failed`);
    assert.equal(ranCount(), 1, `${name} does not generate`);
  }
  writeFileSync(STUB_LOG, "");
  spawnSync("sh", ["-e", ".husky/post-checkout", "old", "new", "0"], {
    cwd: bound,
    encoding: "utf8",
    env: { ...base, STUB_LOG },
  });
  assert.equal(ranCount(), 0, "a file checkout generates");

  const packageText = readFileSync(path.join(repo, "package.json"), "utf8");
  assert.ok(
    packageText.includes("bash scripts/run-node.sh scripts/generate-local-adapters.mjs"),
    "dependency install does not generate"
  );

  for (const settings of [
    ".claude/settings.json",
    ".codex/hooks.json",
    ".commandcode/settings.json",
    ".muse/hooks.json",
  ]) {
    const text = readFileSync(path.join(repo, settings), "utf8");
    assert.ok(text.includes("scripts/run-node.sh"), `${settings} registers no generator through run-node`);
    writeFileSync(STUB_LOG, "");
    const commands = sessionStartCommands(text);
    const run = spawnSync("bash", ["-c", commands.join("\n")], {
      cwd: bound,
      encoding: "utf8",
      env: { ...base, CLAUDE_PROJECT_DIR: bound, STUB_LOG },
    });
    assert.equal(run.status, 0, `${settings}: the SessionStart command failed`);
    assert.equal(ranCount(), 1, `${settings}: the SessionStart command does not generate`);
  }

  copyInto(bound, ".pi/extensions/generate-adapters.js");
  writeFileSync(path.join(bound, ".pi/package.json"), '{"type":"module"}\n');
  writeFileSync(STUB_LOG, "");
  const piProgram = [
    "const { default: register } = await import(process.argv[1]);",
    "const handlers = new Map();",
    "register({ on: (event, handler) => handlers.set(event, handler) });",
    'await handlers.get("session_start")({ type: "session_start" }, { cwd: process.argv[2] });',
    "",
  ].join("\n");
  const pi = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", piProgram, path.join(bound, ".pi/extensions/generate-adapters.js"), bound],
    {
      cwd: elsewhere,
      encoding: "utf8",
      env: { ...base, STUB_LOG },
    }
  );
  assert.equal(pi.status, 0, "Pi session start failed");
  assert.equal(ranCount(), 1, "Pi session start does not generate");

  if (!HAS_TYPESCRIPT) {
    return;
  }
  copyInto(bound, ".opencode/plugins/generate-adapters.ts");
  writeFileSync(path.join(bound, ".opencode/package.json"), '{"type":"module"}\n');
  writeFileSync(STUB_LOG, "");
  const opencode = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", OPENCODE_PROGRAM, path.join(bound, ".opencode/plugins/generate-adapters.ts")],
    {
      cwd: elsewhere,
      encoding: "utf8",
      env: { ...base, STUB_LOG },
      timeout: HOOK_TIMEOUT_MS,
    }
  );
  assert.equal(
    opencode.status,
    0,
    `OpenCode load and session creation do not generate: ${opencode.stderr.split("\n").find((line) => line.includes("Error")) ?? ""}`
  );
});

/**
 * Commits nothing here: the head of a fixture repository, found by its own Git.
 */
await test("a new worktree runs the post-checkout hook over the repository's own generator, outside a boundary", () => {
  writeExecutable(path.join(root, "hippo"), quickStubs.hippo);
  writeExecutable(path.join(root, "rhino"), quickStubs.rhino);
  const primary = path.join(work, "primary");
  mkdirSync(path.join(primary, ".husky/_"), { recursive: true });
  mkdirSync(path.join(primary, "scripts"), { recursive: true });
  spawnSync("git", ["init", "-q", primary], { env: base });
  spawnSync("git", ["-C", primary, "config", "core.hooksPath", ".husky/_"], { env: base });
  for (const name of ["post-checkout", "post-merge"]) {
    writeExecutable(
      path.join(primary, ".husky/_", name),
      `#!/usr/bin/env sh
exec sh -e "$(dirname "$(dirname "$0")")/${name}" "$@"
`
    );
    copyInto(primary, `.husky/${name}`);
  }
  writeFileSync(path.join(primary, "note"), "synthetic\n");
  spawnSync("git", ["-C", primary, "add", "note"], { env: base });
  commitFixture(primary, "older");
  const older = headOf(primary);
  for (const relative of [GENERATE_ENTRY, RUN_NODE, ...LIB_FILES]) {
    copyInto(primary, relative);
  }
  copyFileSync(path.join(root, "rhino"), path.join(primary, "rhino"));
  copyFileSync(path.join(root, "hippo"), path.join(primary, "hippo"));
  spawnSync("git", ["-C", primary, "add", "scripts", "rhino", "hippo", ".husky/post-checkout", ".husky/post-merge"], {
    env: base,
  });
  commitFixture(primary, "current");
  const current = headOf(primary);

  writeFileSync(STUB_LOG, "");
  const plain = path.join(work, "plain");
  const added = spawnSync("git", ["-C", primary, "worktree", "add", "-q", "--detach", plain, current], {
    encoding: "utf8",
    env: { ...base, STUB_LOG },
  });
  assert.equal(added.status, 0, "worktree add failed");
  assert.ok(
    logLines().includes(`cwd ${realpathSync(plain)}`),
    "a new worktree does not generate: the fixture runs no hook"
  );
  assert.ok(logLines().includes(BOUNDARY), "a new worktree generates outside a HIPPO boundary");

  writeFileSync(STUB_LOG, "");
  const olderPath = path.join(work, "older");
  const olderAdded = spawnSync("git", ["-C", primary, "worktree", "add", "-q", "--detach", olderPath, older], {
    encoding: "utf8",
    env: { ...base, STUB_LOG },
  });
  assert.equal(olderAdded.status, 0, "worktree add of an older revision: want exit 0");
  assert.equal(olderAdded.stdout + olderAdded.stderr, "", "worktree add of an older revision: the hook is not silent");
  const postMerge = spawnSync("sh", ["-e", path.join(primary, ".husky/_/post-merge"), "0"], {
    cwd: olderPath,
    encoding: "utf8",
    env: { ...base, STUB_LOG },
  });
  assert.equal(postMerge.status, 0, "post-merge without the generator: want exit 0");
  assert.equal(postMerge.stdout + postMerge.stderr, "", "post-merge without the generator: the hook is not silent");
});

const PLUGIN_SKIP = HAS_TYPESCRIPT ? false : "node cannot load TypeScript (22.18 or later can)";
const PLUGIN_PROGRAM = [
  "const [pluginPath, mode] = process.argv.slice(2);",
  "const { default: plugin } = await import(pluginPath);",
  "const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));",
  "const event = {",
  "  async *subscribe() {",
  '    if (mode === "watch-fails") throw new Error("feed closed");',
  '    if (mode === "any-values") {',
  `      await wait(${PLUGIN_TICK_MS});`,
  "      yield null;",
  `      await wait(${PLUGIN_TICK_MS});`,
  "      yield undefined;",
  `      await wait(${PLUGIN_TICK_MS});`,
  "      yield 0;",
  "    }",
  '    if (mode === "spawn-throws") {',
  `      await wait(${PLUGIN_TICK_MS});`,
  '      yield { type: "session.created" };',
  "    }",
  '    if (mode === "dropped") {',
  '      yield { type: "session.created" };',
  '      yield { type: "session.created" };',
  `      await wait(${SESSION_WAIT_MS});`,
  '      yield { type: "session.created" };',
  "    }",
  "  },",
  "};",
  'if (mode === "spawn-throws") {',
  '  const { default: childProcess } = await import("node:child_process");',
  '  const { syncBuiltinESMExports } = await import("node:module");',
  "  const realSpawn = childProcess.spawn;",
  "  let calls = 0;",
  "  childProcess.spawn = (...args) => {",
  "    calls += 1;",
  '    if (calls === 1) throw new Error("spawn exploded");',
  "    return realSpawn(...args);",
  "  };",
  "  syncBuiltinESMExports();",
  "}",
  'if (mode === "spawn-no-stdio") {',
  '  const { default: childProcess } = await import("node:child_process");',
  '  const { syncBuiltinESMExports } = await import("node:module");',
  '  const { EventEmitter } = await import("node:events");',
  "  childProcess.spawn = () => {",
  "    const child = new EventEmitter();",
  "    process.nextTick(() => {",
  '      child.emit("error", Object.assign(new Error("spawn bash EMFILE"), { code: "EMFILE" }));',
  '      child.emit("close", -24, null);',
  "    });",
  "    return child;",
  "  };",
  "  syncBuiltinESMExports();",
  "}",
  "const started = Date.now();",
  "await plugin.setup({ event });",
  `if (Date.now() - started > ${PLUGIN_SETUP_LIMIT_MS}) throw new Error("setup waited for a run");`,
  `await wait(${TERM_WAIT_MS});`,
  "",
].join("\n");

/** @type {string | undefined} */
let pluginDirectory;
/**
 * The OpenCode plugin's fixture: the plugin copied in, with its own generator stub. Created once.
 * @returns {string}
 */
function pluginCases() {
  if (pluginDirectory === undefined) {
    const dir = path.join(work, "plugin-cases");
    mkdirSync(path.join(dir, "scripts"), { recursive: true });
    mkdirSync(path.join(dir, ".opencode/plugins"), { recursive: true });
    writeFileSync(path.join(dir, ".opencode/package.json"), '{"type":"module"}\n');
    copyInto(dir, ".opencode/plugins/generate-adapters.ts");
    copyInto(dir, RUN_NODE);
    pluginDirectory = realpathSync(dir);
  }
  return pluginDirectory;
}

/**
 * Replaces the plugin fixture's generator stub with a Node entry body.
 * @param {string} body
 */
function setPluginGenerator(body) {
  writeFileSync(path.join(pluginCases(), "scripts/generate-local-adapters.mjs"), body);
}

/**
 * Counts the lines that say ran in a run file.
 * @param {string} runs
 * @returns {number}
 */
function countRuns(runs) {
  return existsSync(runs)
    ? readFileSync(runs, "utf8")
        .split("\n")
        .filter((line) => line === "ran").length
    : 0;
}

/**
 * Runs the plugin's setup over an event feed that follows a mode, with PATH overridden.
 * @param {string} mode
 * @param {string} [runPath]
 * @returns {{ runs: number, status: number | null, stderr: string }}
 */
function pluginRun(mode, runPath = base.PATH ?? "") {
  const dir = pluginCases();
  const runs = path.join(dir, "runs");
  rmSync(runs, { force: true });
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "-", path.join(dir, ".opencode/plugins/generate-adapters.ts"), mode],
    {
      encoding: "utf8",
      env: { ...base, PATH: runPath, PLUGIN_RUNS: runs },
      input: PLUGIN_PROGRAM,
    }
  );
  return { runs: countRuns(runs), status: run.status, stderr: run.stderr };
}

const RAN_STUB = String.raw`import { appendFileSync } from "node:fs";
appendFileSync(process.env.PLUGIN_RUNS, "ran\n");
`;

await test(
  "the OpenCode plugin's warning for a failing run is its standard error, and setup still returns",
  { skip: PLUGIN_SKIP },
  () => {
    setPluginGenerator(String.raw`process.stderr.write("boom\n");
process.exitCode = ${EXIT_CODE};
`);
    const run = pluginRun("quiet");
    assert.equal(run.status, 0, "plugin with a failing run: want exit 0");
    assert.equal(run.stderr, "boom\n", "plugin with a failing run: want its standard error as the one warning");
  }
);

await test("a silent failing run reports the failure message instead", { skip: PLUGIN_SKIP }, () => {
  setPluginGenerator(`process.exitCode = ${EXIT_CODE};\n`);
  const run = pluginRun("quiet");
  const entry = path.join(pluginCases(), "scripts/generate-local-adapters.mjs");
  assert.equal(run.status, 0, "plugin with a silent failing run: want exit 0");
  assert.equal(
    run.stderr,
    `${TIMEOUT_NOTE}: bash ${path.join(pluginCases(), RUN_NODE)} ${entry}\n`,
    "plugin with a silent failing run: want the failure message"
  );
});

await test(
  "requests that arrive while a run is active are dropped, and later ones run again",
  { skip: PLUGIN_SKIP },
  () => {
    setPluginGenerator(String.raw`import { appendFileSync } from "node:fs";
await new Promise((resolve) => setTimeout(resolve, ${SETTLE_MS}));
appendFileSync(process.env.PLUGIN_RUNS, "ran\n");
`);
    const run = pluginRun("dropped");
    assert.equal(run.status, 0, "plugin with dropped requests: want exit 0");
    assert.equal(run.runs, DROPPED_RUNS, "plugin with dropped requests: want the load run and one later run only");
  }
);

await test("a feed that stops is reported as one warning, and setup still returns", { skip: PLUGIN_SKIP }, () => {
  const run = pluginRun("watch-fails");
  assert.equal(run.status, 0, "plugin with a stopped feed: want exit 0");
  assert.equal(
    run.stderr,
    "warning: adapter generation stopped watching: Error: feed closed\n",
    "plugin with a stopped feed: want the watch warning"
  );
});

await test("a standard error with a successful exit is still the one warning, trimmed", { skip: PLUGIN_SKIP }, () => {
  setPluginGenerator(String.raw`process.stderr.write("  note  \n");
`);
  const run = pluginRun("quiet");
  assert.equal(run.status, 0, "plugin with standard error and exit 0: want exit 0");
  assert.equal(
    run.stderr,
    "note\n",
    "plugin with standard error and exit 0: want the trimmed standard error as the one warning"
  );
});

await test("a silent successful run writes nothing, and the load runs it once", { skip: PLUGIN_SKIP }, () => {
  setPluginGenerator(RAN_STUB);
  const run = pluginRun("quiet");
  assert.equal(run.status, 0, "plugin with a silent successful run: want exit 0");
  assert.equal(run.stderr, "", "plugin with a silent successful run: wrote to standard error");
  assert.equal(run.runs, 1, "plugin with a silent successful run: want the load run only");
});

await test(
  "a session event of any value, null and undefined included, generates and does not end the watch",
  { skip: PLUGIN_SKIP },
  () => {
    setPluginGenerator(RAN_STUB);
    const run = pluginRun("any-values");
    assert.equal(run.status, 0, "plugin with session events of any value: want exit 0");
    assert.equal(
      run.runs,
      EVENT_RUNS,
      "plugin with session events of any value: want the load run and one run per event"
    );
    assert.equal(run.stderr, "", "plugin with session events of any value: wrote to standard error");
  }
);

await test(
  "a missing bash is a spawn failure: one warning with its message, and setup still returns",
  { skip: PLUGIN_SKIP },
  () => {
    const nodeOnly = path.join(work, "node-only");
    mkdirSync(nodeOnly, { recursive: true });
    symlinkSync(process.execPath, path.join(nodeOnly, "node"));
    const run = pluginRun("quiet", nodeOnly);
    assert.equal(run.status, 0, "plugin without bash: want exit 0");
    assert.equal(run.stderr, "spawn bash ENOENT\n", "plugin without bash: want the spawn failure as the one warning");
  }
);

await test(
  "a synchronous spawn failure reports one generation warning, and the later request runs",
  { skip: PLUGIN_SKIP },
  () => {
    setPluginGenerator(RAN_STUB);
    const run = pluginRun("spawn-throws");
    assert.equal(run.status, 0, "plugin with a synchronous spawn failure: want exit 0");
    assert.equal(
      run.stderr,
      "warning: adapter generation failed: Error: spawn exploded\n",
      "plugin with a synchronous spawn failure: want one generation warning"
    );
    assert.equal(run.runs, 1, "plugin after a synchronous spawn failure: want the later request to run");
  }
);

await test(
  "a spawn that returns no standard error stream reports its error as the one warning",
  { skip: PLUGIN_SKIP },
  () => {
    const run = pluginRun("spawn-no-stdio");
    assert.equal(run.status, 0, "plugin with a child that has no stdio streams: want exit 0");
    assert.equal(
      run.stderr,
      "spawn bash EMFILE\n",
      "plugin with a child that has no stdio streams: want the spawn error as the one warning"
    );
  }
);

await test("the entry does nothing under CI and exits 0, through its own process, leaving its home empty", () => {
  withScratch((dir) => {
    const run = runEntryProcess("scripts/generate-local-adapters.mjs", { env: hermeticEnv(dir) });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout + run.stderr, "");
    assert.deepEqual(readdirSync(path.join(dir, "home")), []);
  });
});
