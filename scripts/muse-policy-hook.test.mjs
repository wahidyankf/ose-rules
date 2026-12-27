import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, runEntry as runEntryProcess, withScratch } from "./lib/entry-run.mjs";
import { runMusePolicyHook } from "./lib/muse-policy-hook.mjs";
import { initRepository } from "./lib/git-fixture.mjs";

const repo = path.resolve(import.meta.dirname, "..");
const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), "muse-hook-")));
const scratchHome = path.join(scratch, "home");
/** The radix of the random names the fixtures take. */
const RANDOM_RADIX = 36;
/** The characters of a random name that the fixtures skip, the leading zero and point. */
const RANDOM_SKIP = 2;
/** The attempts a removal makes when the platform reports a busy entry, so a late write cannot leave the scratch behind. */
const RM_RETRIES = 5;
mkdirSync(scratchHome);
process.on("exit", () => {
  rmSync(scratch, { force: true, maxRetries: RM_RETRIES, recursive: true });
});
const ENTRY = path.join(repo, "scripts/muse-policy-hook.mjs");
const EXIT_ALLOW = 0;
const EXIT_DENY = 2;
const EXIT_UNSTARTED = 127;
const INVALID = "Invalid Muse hook payload.\n";
const EMPTY = "Empty Muse hook payload.\n";
const FAILED = "Repository policy endpoint failed; tool refused.\n";

/**
 * A recorder for the error and output streams.
 * @typedef {{ errors: string[], outputs: string[], io: { err: (text: string) => void, out: (text: string) => void }
 * }} Recorder
 */

/**
 * Creates a recorder for the error and output streams.
 * @returns {Recorder}
 */
function recorder() {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const outputs = [];
  return {
    errors,
    io: {
      err: (text) => {
        errors.push(text);
      },
      out: (text) => {
        outputs.push(text);
      },
    },
    outputs,
  };
}

/**
 * An endpoint that cannot start.
 * @returns {Promise<{ status: number, stderr: string, stdout: string }>}
 */
async function endpointUnstarted() {
  return { status: EXIT_UNSTARTED, stderr: "", stdout: "" };
}

/**
 * An endpoint that denies, with its own note on standard error.
 * @returns {Promise<{ status: number, stderr: string, stdout: string }>}
 */
async function endpointDenied() {
  return { status: 0, stderr: "endpoint note\n", stdout: '{"deny":true}\n\n' };
}

/**
 * An endpoint that allows silently, with a note on standard error.
 * @returns {Promise<{ status: number, stderr: string, stdout: string }>}
 */
async function endpointSilent() {
  return { status: 0, stderr: "note\n", stdout: "\n" };
}

/**
 * Runs the Muse adapter entry with arguments and standard input, keeping its status and streams.
 * @param {string[]} args
 * @param {string} [stdin]
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function run(args, stdin = "") {
  return spawnSync(process.execPath, [ENTRY, ...args], { encoding: "utf8", input: stdin });
}

/**
 * A Muse PreToolUse payload for a tool and its input, as the harness sends it.
 * @param {string} toolName
 * @param {string} toolInput
 * @returns {string}
 */
function payload(toolName, toolInput) {
  return (
    `{"hook_event_name":"PreToolUse","tool_name":"${toolName}","tool_input":${toolInput},` +
    `"cwd":"${repo}","session_id":"test"}`
  );
}

/**
 * Asserts the verdict: an allow is silent on stdout with exit 0, and every deny explains on stderr with exit 2.
 * @param {string} description
 * @param {number} want
 * @param {string[]} args
 * @param {string} stdin
 */
function check(description, want, args, stdin) {
  const result = run(args, stdin);
  assert.equal(result.status, want, `${description} (want exit ${want}, got ${result.status})`);
  if (want === EXIT_ALLOW) {
    assert.equal(result.stdout, "", `${description} (allow must stay silent)`);
  } else {
    assert.notEqual(result.stderr, "", `${description} (deny must explain on stderr)`);
  }
}

await test("rejects wrong args", () => {
  check("rejects wrong args", EXIT_DENY, ["bogus"], "");
});

await test("fails closed on empty stdin", () => {
  check("fails closed on empty stdin", EXIT_DENY, ["agent-policy"], "");
});

await test("fails closed on garbage stdin", () => {
  check("fails closed on garbage stdin", EXIT_DENY, ["agent-policy"], "not json");
});

await test("allows a plain repo read", () => {
  check("allows a plain repo read", EXIT_ALLOW, ["agent-policy"], payload("read_file", '{"path":"AGENTS.md"}'));
});

await test("denies a Muse write to .env", () => {
  check(
    "denies a Muse write to .env",
    EXIT_DENY,
    ["agent-policy"],
    payload("write_file", '{"content":"x","path":".env"}')
  );
});

await test("denies a Muse shell reference to .env", () => {
  check(
    "denies a Muse shell reference to .env",
    EXIT_DENY,
    ["agent-policy"],
    payload("bash", '{"command":"cat .env"}')
  );
});

await test("the wrong-args and empty-payload refusals write their reason and do not read standard input", async () => {
  const seen = recorder();
  /** @type {number[]} */
  const reads = [];
  const readStdin = () => {
    reads.push(1);
    return "";
  };
  assert.equal(await runMusePolicyHook({ args: ["bogus"], io: seen.io, readStdin, root: repo }), EXIT_DENY);
  assert.equal(reads.length, 0, "wrong args read standard input");
  assert.equal(await runMusePolicyHook({ args: ["agent-policy"], io: seen.io, readStdin, root: repo }), EXIT_DENY);
  assert.deepEqual(seen.errors, [INVALID, EMPTY]);
});

await test("an endpoint that cannot run refuses the tool with its own message", async () => {
  const seen = recorder();
  const status = await runMusePolicyHook({
    args: ["agent-policy"],
    io: seen.io,
    readStdin: () => "{}\n",
    root: repo,
    run: endpointUnstarted,
  });
  assert.equal(status, EXIT_DENY);
  assert.deepEqual(seen.errors, [FAILED]);
});

await test("an endpoint's denial is its output on stderr with exit 2, and its stderr passes through", async () => {
  const seen = recorder();
  const status = await runMusePolicyHook({
    args: ["agent-policy"],
    io: seen.io,
    readStdin: () => "{}",
    root: repo,
    run: endpointDenied,
  });
  assert.equal(status, EXIT_DENY);
  assert.deepEqual(seen.errors, ["endpoint note\n", '{"deny":true}\n']);
});

await test("an endpoint's silent allow exits 0 without output, and its stderr still passes through", async () => {
  const seen = recorder();
  const status = await runMusePolicyHook({
    args: ["agent-policy"],
    io: seen.io,
    readStdin: () => "{}",
    root: repo,
    run: endpointSilent,
  });
  assert.equal(status, EXIT_ALLOW);
  assert.deepEqual(seen.errors, ["note\n"]);
  assert.deepEqual(seen.outputs, []);
});

await test("with no streams given, the refusal goes to this process's stderr and the hook refuses", async () => {
  assert.equal(await runMusePolicyHook({ args: ["bogus"], readStdin: () => "", root: repo }), EXIT_DENY);
});

// The configured PreToolUse command, run as Muse runs it, refuses with status 2 when Node cannot be found and when the
// entry crashes, so a broken host never lets a call through with a non-blocking status.
/**
 * A property of a value that may not be an object, read as unknown.
 * @param {unknown} value - the value that holds the property
 * @param {string} key - the property's name
 * @returns {unknown} the property
 */
function fieldOf(value, key) {
  /** @type {unknown} */
  const found = typeof value === "object" && value !== null ? Reflect.get(value, key) : null;
  return found;
}

/**
 * The command of the first PreToolUse hook in a Muse hooks file.
 * @param {string} text - the hooks file's JSON text
 * @returns {string} the command
 */
function preToolCommandOf(text) {
  /** @type {unknown} */
  const hooks = JSON.parse(text);
  const pre = fieldOf(fieldOf(hooks, "hooks"), "PreToolUse");
  /** @type {unknown} */
  const first = Array.isArray(pre) ? pre[0] : undefined;
  const inner = fieldOf(first, "hooks");
  /** @type {unknown} */
  const innerFirst = Array.isArray(inner) ? inner[0] : undefined;
  const command = fieldOf(innerFirst, "command");
  if (typeof command !== "string") {
    throw new TypeError("the PreToolUse command is not a string");
  }
  return command;
}

/** The configured PreToolUse command of the Muse hooks file. */
const PRE_TOOL_COMMAND = preToolCommandOf(readFileSync(path.join(repo, ".muse/hooks.json"), "utf8"));

/**
 * Runs the configured PreToolUse command in a fixture checkout, with only the given directories on PATH.
 * @param {string} checkout
 * @param {string} pathEntry
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function runPreToolCommand(checkout, pathEntry) {
  return spawnSync("/bin/sh", ["-c", PRE_TOOL_COMMAND], {
    cwd: checkout,
    encoding: "utf8",
    env: { HOME: scratchHome, PATH: pathEntry },
    input: "{}",
  });
}

/**
 * A fixture checkout holding the two scripts the command runs, with the entry replaced by the given text.
 * @param {string} entry
 * @returns {string}
 */
function fixtureCheckout(entry) {
  const checkout = path.join(scratch, `checkout-${Math.random().toString(RANDOM_RADIX).slice(RANDOM_SKIP)}`);
  mkdirSync(path.join(checkout, "scripts"), { recursive: true });
  initRepository(checkout, { ceiling: scratch });
  copyFileSync(path.join(repo, "scripts/run-node.sh"), path.join(checkout, "scripts/run-node.sh"));
  writeFileSync(path.join(checkout, "scripts/muse-policy-hook.mjs"), entry);
  return checkout;
}

await test("the configured PreToolUse command ends with the refusal that keeps a missing Node closed", () => {
  assert.ok(PRE_TOOL_COMMAND.endsWith("|| exit 2"), PRE_TOOL_COMMAND);
});

await test("the configured PreToolUse command refuses with status 2 when no Node can be found", () => {
  const checkout = fixtureCheckout("process.exitCode = 0;\n");
  const bin = path.join(scratch, "no-node-bin");
  mkdirSync(bin, { recursive: true });
  for (const tool of ["bash", "git"]) {
    symlinkSync(spawnSync("which", [tool], { encoding: "utf8" }).stdout.trim(), path.join(bin, tool));
  }
  const result = runPreToolCommand(checkout, bin);
  assert.equal(result.status, EXIT_DENY, result.stderr);
  assert.equal(result.stdout, "");
});

await test("the configured PreToolUse command refuses with status 2 when the entry crashes", () => {
  const checkout = fixtureCheckout("throw new Error('crashed entry');\n");
  const result = runPreToolCommand(checkout, `${path.dirname(process.execPath) + path.delimiter}/usr/bin:/bin`);
  assert.equal(result.status, EXIT_DENY, result.stderr);
});

const EXIT_DENY_STATUS = 2;

await test("the entry refuses an invalid argument list, through its own process", () => {
  withScratch((dir) => {
    const refusal = runEntryProcess("scripts/muse-policy-hook.mjs", { env: hermeticEnv(dir), input: "{}" });
    assert.equal(refusal.status, EXIT_DENY_STATUS);
    assert.equal(refusal.stderr, "Invalid Muse hook payload.\n");
  });
});

/** Two mebibytes, a payload that outlives a pipe buffer twice over. */
const TWO_MEBIBYTES = 2_097_152;

await test("the entry refuses an empty payload, through its own process", () => {
  withScratch((dir) => {
    const refusal = runEntryProcess("scripts/muse-policy-hook.mjs", {
      args: ["agent-policy"],
      env: hermeticEnv(dir),
      input: "",
    });
    assert.equal(refusal.status, EXIT_DENY_STATUS);
    assert.equal(refusal.stderr, "Empty Muse hook payload.\n");
  });
});

await test("the entry refuses when standard input cannot be read, as an empty payload", () => {
  withScratch((dir) => {
    const fd = openSync(path.join(dir, "write-only"), "w");
    try {
      const refusal = runEntryProcess("scripts/muse-policy-hook.mjs", {
        args: ["agent-policy"],
        env: hermeticEnv(dir),
        stdinFd: fd,
      });
      assert.equal(refusal.status, EXIT_DENY_STATUS);
      assert.equal(refusal.stderr, "Empty Muse hook payload.\n");
    } finally {
      closeSync(fd);
    }
  });
});

await test("the entry reads its whole standard input before it refuses invalid arguments", () => {
  withScratch((dir) => {
    const refusal = runEntryProcess("scripts/muse-policy-hook.mjs", {
      args: ["bogus"],
      env: hermeticEnv(dir),
      input: "x".repeat(TWO_MEBIBYTES),
    });
    assert.equal(refusal.error, undefined);
    assert.equal(refusal.status, EXIT_DENY_STATUS);
    assert.equal(refusal.stderr, "Invalid Muse hook payload.\n");
  });
});
