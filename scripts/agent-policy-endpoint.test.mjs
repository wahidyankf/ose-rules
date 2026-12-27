// Tests for agent-policy-endpoint.mjs and its lib module. The endpoint decides one native invocation for its
// checkout: it
// reads the invocation, applies the checkout's secret policy, and runs the compute guard for a Bash call in a
// repository
// that holds a HIPPO lock. Each refusal it writes is one JSON line, and silence allows the call.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { endpointOutput } from "./lib/agent-policy-endpoint.mjs";
import { initRepository, isolatedGitEnv } from "./lib/git-fixture.mjs";

for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) {
    Reflect.deleteProperty(process.env, name);
  }
}
Object.assign(process.env, isolatedGitEnv());

const SCRIPTS = import.meta.dirname;
const EXECUTABLE = 0o755;
const POLICY = JSON.stringify({ allowed_paths: [], protected_paths: [".env"] });
const runRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "endpoint-test-")));
process.on("exit", () => {
  rmSync(runRoot, { force: true, recursive: true });
});
// The endpoint reads the caller's home directory, so each run gets a home of its own, removed with runRoot.
const homeRoot = path.join(runRoot, "home");
mkdirSync(homeRoot);
process.env.HOME = homeRoot;

/**
 * Makes a fixture checkout with the endpoint's own files and a policy, and the given extra files copied from the repo.
 * @param {string} name
 * @param {string[]} copied - repository files, relative to the scripts directory, to copy into the checkout
 * @returns {string} the checkout's physical root
 */
function checkout(name, copied = []) {
  const root = path.join(runRoot, name);
  initRepository(root, { ceiling: runRoot });
  mkdirSync(path.join(root, "scripts/lib"), { recursive: true });
  mkdirSync(path.join(root, ".agents"), { recursive: true });
  writeFileSync(path.join(root, ".agents/agent-policy.json"), POLICY);
  for (const file of copied) {
    copyFileSync(path.join(SCRIPTS, file), path.join(root, "scripts", file));
  }
  return realpathSync(root);
}

/**
 * The guard's files, which a checkout needs to run the compute guard.
 * @returns {string[]}
 */
function guardFiles() {
  return [
    "agent-hippo-guard.mjs",
    ...readdirSync(path.join(SCRIPTS, "lib"))
      .filter((name) => name.startsWith("hippo-guard"))
      .map((name) => `lib/${name}`),
  ];
}

/**
 * Runs the endpoint over an input text for a checkout, with the given arguments.
 * @param {string} root
 * @param {string[]} args
 * @param {string} input
 * @returns {string}
 */
function decide(root, args, input) {
  return endpointOutput(path.join(root, "scripts/agent-policy-endpoint.mjs"), args, () => input);
}

/**
 * A Bash invocation in a checkout, as the native payload carries it.
 * @param {string} root
 * @param {string} command
 * @returns {string}
 */
function bash(root, command) {
  return JSON.stringify({ cwd: root, tool_input: { command }, tool_name: "Bash" });
}

/**
 * A Read invocation of a file in a checkout, as the native payload carries it.
 * @param {string} root
 * @param {string} file
 * @returns {string}
 */
function read(root, file) {
  return JSON.stringify({ cwd: root, tool_input: { file_path: path.join(root, file) }, tool_name: "Read" });
}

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
 * Parses a JSON text; the caller reads its fields through fieldOf.
 * @param {string} text - the JSON text
 * @returns {unknown} the value
 */
function parseRecord(text) {
  /** @type {unknown} */
  const value = JSON.parse(text);
  return value;
}

/**
 * Asserts the endpoint refuses with a reason that contains the expected text.
 * @param {string} output - the endpoint's output
 * @param {string} reason - the text the reason must contain
 */
function assertRefused(output, reason) {
  const details = fieldOf(parseRecord(output), "hookSpecificOutput");
  assert.equal(fieldOf(details, "permissionDecision"), "deny");
  const text = fieldOf(details, "permissionDecisionReason");
  assert.ok(typeof text === "string" && text.includes(reason), output);
}

await test("an endpoint started without a script path throws", () => {
  assert.throws(() => endpointOutput(undefined, [], () => "{}"), /without a script path/u);
});

await test("an endpoint whose script path has no root throws", () => {
  assert.throws(() => endpointOutput(path.join(runRoot, "missing/scripts/x.mjs"), [], () => "{}"));
});

await test("an invalid harness is refused as a policy failure", () => {
  const root = checkout("invalid-harness");
  assertRefused(decide(root, ["--harness", "vim"], read(root, "a.md")), "could not normalize or evaluate");
});

await test("a harness flag without its value is refused as a policy failure", () => {
  const root = checkout("harness-odd");
  assertRefused(decide(root, ["--harness"], read(root, "a.md")), "could not normalize or evaluate");
  assertRefused(decide(root, ["--other", "claude"], read(root, "a.md")), "could not normalize or evaluate");
});

await test("an invocation that is not JSON is refused as a policy failure", () => {
  const root = checkout("not-json");
  assertRefused(decide(root, [], "{"), "could not normalize or evaluate");
});

await test("an empty invocation batch is refused", () => {
  const root = checkout("empty-batch");
  assertRefused(decide(root, [], JSON.stringify({ invocations: [], version: 1 })), "could not normalize or evaluate");
});

await test("a Serena tool call is left to the proxy's own preflight", () => {
  const root = checkout("serena");
  const input = JSON.stringify({ cwd: root, tool_input: {}, tool_name: "mcp__serena__find_symbol" });
  assert.equal(decide(root, [], input), "");
});

await test("a Serena tool call under the opencode harness is judged by the endpoint", () => {
  const root = checkout("serena-opencode");
  const input = JSON.stringify({ cwd: root, tool_input: {}, tool_name: "mcp__serena__find_symbol" });
  assert.equal(decide(root, ["--harness", "opencode"], input), "");
});

await test("a read of a protected path is refused by the checkout's secret policy", () => {
  const root = checkout("secret");
  assertRefused(decide(root, ["--harness", "claude"], read(root, ".env")), "");
});

await test("a read of an unprotected path is allowed", () => {
  const root = checkout("unprotected");
  assert.equal(decide(root, [], read(root, "README.md")), "");
});

await test("a policy that cannot be read refuses the call", () => {
  const root = checkout("no-policy");
  rmSync(path.join(root, ".agents/agent-policy.json"));
  assertRefused(decide(root, [], read(root, "README.md")), "could not normalize or evaluate");
});

await test("a call from another repository is not judged by this checkout", () => {
  const root = checkout("other-repo");
  const other = checkout("other-repo-target");
  assert.equal(decide(root, [], read(other, ".env")), "");
});

await test("a repeated target is judged once", () => {
  const root = checkout("repeated");
  const input = JSON.stringify([
    { cwd: root, tool_input: { file_path: path.join(root, "README.md") }, tool_name: "Read" },
    { cwd: root, tool_input: { file_path: path.join(root, "README.md") }, tool_name: "Read" },
  ]);
  assert.equal(decide(root, [], JSON.stringify({ invocations: parseRecord(input), version: 1 })), "");
});

await test("a Bash call in a checkout without a HIPPO lock is not judged by the compute guard", () => {
  const root = checkout("no-lock", guardFiles());
  assert.equal(decide(root, [], bash(root, "npm ci")), "");
});

await test("a Bash call with a HIPPO lock but no compute guard is refused as unavailable", () => {
  const root = checkout("no-guard");
  writeFileSync(path.join(root, "hippo.lock"), "");
  assertRefused(decide(root, [], bash(root, "npm ci")), "Repository compute guard is unavailable");
});

await test("a Bash call the compute guard refuses is refused with the guard's own payload", () => {
  const root = checkout("guard-deny", guardFiles());
  writeFileSync(path.join(root, "hippo.lock"), "");
  writeFileSync(path.join(root, "hippo"), "#!/bin/sh\n");
  chmodSync(path.join(root, "hippo"), EXECUTABLE);
  assertRefused(decide(root, [], bash(root, "npm ci")), "must run inside one outer HIPPO boundary");
});

await test("a Bash call the compute guard allows is allowed", () => {
  const root = checkout("guard-allow", guardFiles());
  writeFileSync(path.join(root, "hippo.lock"), "");
  assert.equal(decide(root, [], bash(root, "npm run lint")), "");
});

await test("a compute guard that exits with an error refuses the call", () => {
  const root = checkout("guard-fails");
  writeFileSync(path.join(root, "hippo.lock"), "");
  writeFileSync(
    path.join(root, "scripts/agent-hippo-guard.mjs"),
    'process.stdin.resume();\nprocess.stdin.on("end", () => {\n  process.exitCode = 3;\n});\n'
  );
  assertRefused(decide(root, [], bash(root, "npm ci")), "Repository compute guard failed");
});

await test("a compute guard that writes text that is not JSON refuses the call", () => {
  const root = checkout("guard-text");
  writeFileSync(path.join(root, "hippo.lock"), "");
  writeFileSync(
    path.join(root, "scripts/agent-hippo-guard.mjs"),
    'process.stdin.resume();\nprocess.stdin.on("end", () => process.stdout.write("not json"));\n'
  );
  assertRefused(decide(root, [], bash(root, "npm ci")), "could not normalize or evaluate");
});

/** One mebibyte, the size a payload needs to outlive a pipe buffer. */
const MEBIBYTE = 1_048_576;
/** Two mebibytes, a payload that outlives a pipe buffer twice over. */
const TWO_MEBIBYTES = 2_097_152;
/** The refusal the entry writes when standard input cannot be read, as ed256bf wrote it for the same failure. */
const UNREADABLE_REFUSAL =
  '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Repository policy could not normalize or evaluate this invocation; tool refused."}}\n';
/** The deny line the native compute hook prints in these tests. */
const NATIVE_DENY = '{"hookSpecificOutput":{"permissionDecision":"deny","permissionDecisionReason":"native"}}';
/** The native compute hook as an adopter ships it: it reads its whole standard input before it decides. */
const NATIVE_HOOK_SOURCE = `#!/bin/bash\ncat >/dev/null\nprintf '%s' '${NATIVE_DENY}'\n`;

/**
 * Writes the native compute hook into a checkout.
 * @param {string} root
 */
function writeNativeHook(root) {
  mkdirSync(path.join(root, ".claude/hooks"), { recursive: true });
  writeFileSync(path.join(root, ".claude/hooks/require-hippo-boundary.sh"), NATIVE_HOOK_SOURCE);
}

await test("a native compute hook takes the place of the repository guard", () => {
  const root = checkout("native-hook");
  writeFileSync(path.join(root, "hippo.lock"), "");
  writeNativeHook(root);
  assertRefused(decide(root, [], bash(root, "npm ci")), "native");
});

await test("a native compute hook is handed a payload larger than a pipe buffer and still decides", () => {
  const root = checkout("native-large");
  writeFileSync(path.join(root, "hippo.lock"), "");
  writeNativeHook(root);
  assertRefused(decide(root, [], bash(root, `npm ci ${"x".repeat(MEBIBYTE + 1)}`)), "native");
});

await test("the endpoint entry reads its whole standard input before it refuses an invalid harness", () => {
  const root = checkout("entry-large", [
    "agent-policy-endpoint.mjs",
    "lib/agent-policy-endpoint.mjs",
    "lib/agent-policy-router.mjs",
    "lib/secret-guard.mjs",
  ]);
  const run = spawnSync(process.execPath, [path.join(root, "scripts/agent-policy-endpoint.mjs"), "--harness", "vim"], {
    cwd: root,
    encoding: "utf8",
    input: "x".repeat(TWO_MEBIBYTES),
  });
  assert.equal(run.error, undefined);
  assert.equal(run.status, 0);
  assertRefused(run.stdout, "could not normalize or evaluate");
});

await test("the endpoint entry refuses a standard input that cannot be read, as a policy failure", () => {
  const root = checkout("entry-unreadable", [
    "agent-policy-endpoint.mjs",
    "lib/agent-policy-endpoint.mjs",
    "lib/agent-policy-router.mjs",
    "lib/secret-guard.mjs",
  ]);
  const fd = openSync(path.join(runRoot, "write-only-stdin"), "w");
  try {
    const run = spawnSync(process.execPath, [path.join(root, "scripts/agent-policy-endpoint.mjs")], {
      cwd: root,
      encoding: "utf8",
      stdio: [fd, "pipe", "pipe"],
    });
    assert.equal(run.status, 0);
    assertRefused(run.stdout, "could not normalize or evaluate");
  } finally {
    closeSync(fd);
  }
});

await test("the endpoint entry refuses a standard input that is a directory, with the refusal for an unreadable input", () => {
  const root = checkout("entry-directory-stdin", [
    "agent-policy-endpoint.mjs",
    "lib/agent-policy-endpoint.mjs",
    "lib/agent-policy-router.mjs",
    "lib/secret-guard.mjs",
  ]);
  // Reading a directory's descriptor fails with EISDIR, so the entry must defer that failure to the library's read.
  const fd = openSync(runRoot, "r");
  try {
    const run = spawnSync(process.execPath, [path.join(root, "scripts/agent-policy-endpoint.mjs")], {
      cwd: root,
      encoding: "utf8",
      stdio: [fd, "pipe", "pipe"],
    });
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0);
    assert.equal(run.stdout, UNREADABLE_REFUSAL);
  } finally {
    closeSync(fd);
  }
});

await test("a memory invocation is judged for its target kind", () => {
  const root = checkout("memory");
  const envelope = {
    invocations: [
      {
        native_tool_name: "read_memory",
        operation_arguments: {},
        repo_root: root,
        requested_path: path.join(root, "notes/a.md"),
        session_cwd: root,
        session_root: root,
        source_path: path.join(root, "notes/a.md"),
        target_kind: "dereference",
        target_path: path.join(root, "notes/a.md"),
        tool_input: {},
        tool_name: "read_memory",
        transport: "serena-memory",
        version: 2,
      },
    ],
    transport: "serena-memory",
    version: 2,
  };
  assert.equal(decide(root, [], JSON.stringify(envelope)), "");
});

await test("the endpoint entry writes the decision it computes and nothing for an allowed call", () => {
  const root = checkout("entry", [
    "agent-policy-endpoint.mjs",
    "lib/agent-policy-endpoint.mjs",
    "lib/agent-policy-router.mjs",
    "lib/secret-guard.mjs",
  ]);
  const denied = spawnSync(
    process.execPath,
    [path.join(root, "scripts/agent-policy-endpoint.mjs"), "--harness", "claude"],
    {
      cwd: root,
      encoding: "utf8",
      input: read(root, ".env"),
    }
  );
  assert.equal(denied.status, 0);
  assert.match(denied.stdout, /"permissionDecision":"deny"/u);
  const allowed = spawnSync(process.execPath, [path.join(root, "scripts/agent-policy-endpoint.mjs")], {
    cwd: root,
    encoding: "utf8",
    input: read(root, "README.md"),
  });
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stdout, "");
});
