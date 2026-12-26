import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const repo = path.resolve(import.meta.dirname, "..");
const work = realpathSync(mkdtempSync(path.join(os.tmpdir(), "cc-selector-")));
const LOCAL_SELECTORS = new Set(
  execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n").filter(Boolean)
);
const FAMILY = "^(SHELL|READ|READ_MULTI|LIST|WRITE|EDIT|SEARCH|GLOB)$";
const ENTRY = "scripts/command-code-policy-hook.mjs";
const RUN_NODE = "scripts/run-node.sh";
const ENTRY_COPIES = [RUN_NODE, ENTRY];
const ROUTER_COPIES = [
  "scripts/agent-policy-router.sh",
  "scripts/agent-policy-router.mjs",
  "scripts/agent-policy-endpoint.mjs",
  "scripts/agent-secret-guard.mjs",
];
const FAKE_ROUTER = [
  "#!/bin/bash",
  "set -euo pipefail",
  'repo=$(cd "$(dirname "$0")/.." && pwd -P)',
  String.raw`printf "%s\n" "$@" > "$repo/argv"`,
  'cat > "$repo/raw"',
  "",
].join("\n");
const FAKE_HOOK = [
  "#!/bin/bash",
  "set -euo pipefail",
  'repo=$(cd "$(dirname "$0")/.." && pwd -P)',
  String.raw`printf "EVAL\n" >> "$repo/evaluations"`,
  'exec /bin/bash "$repo/scripts/agent-policy-router.sh" --endpoint "$@"',
  "",
].join("\n");
const EXECUTABLE = 0o755;
const RAW_PAYLOAD = Buffer.from(
  ' { "tool_name": "shell_command", "tool_input": {"command":"printf", "args":["a b", "literal$()"], "opaque":true} } \n'
);
const TIMEOUT_MS = 120_000;
const EXPECTED_TIMEOUT = 30;
const ALLOWED_COUNT_BEFORE = 1;
const DENY_COUNT = 2;
const FOREIGN_COUNT = 1;

process.on("exit", () => {
  rmSync(work, { force: true, recursive: true });
});

/**
 * The environment the selector runs under: local Git selectors, Git config overrides, and inherited config removed.
 * @param {Record<string, string>} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
function cleanEnvironment(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !LOCAL_SELECTORS.has(name)));
  for (const name of Object.keys(env)) {
    if (name.startsWith("GIT_CONFIG_KEY_") || name.startsWith("GIT_CONFIG_VALUE_")) {
      Reflect.deleteProperty(env, name);
    }
  }
  delete env.GIT_TEMPLATE_DIR;
  return {
    ...env,
    GIT_CEILING_DIRECTORIES: work,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_SYSTEM: "/dev/null",
    PATH: `${path.dirname(process.execPath)}${path.delimiter}${env.PATH ?? ""}`,
    ...extra,
  };
}

const env = cleanEnvironment();
const base = path.join(work, "fixtures");
const a = path.join(base, "A");
const b = path.join(base, "B");
mkdirSync(base);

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
 * Copies every module of the shared library directory, so an endpoint's imports resolve in the fixture.
 * @param {string} directory
 */
function copyLibrary(directory) {
  for (const name of readdirSync(path.join(repo, "scripts/lib"))) {
    if (name.endsWith(".mjs")) {
      copyInto(directory, path.join("scripts/lib", name));
    }
  }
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
 * The native family's bindings for this entry, read from a parsed settings value.
 * @param {unknown} settings
 * @returns {Record<string, unknown>[]}
 */
function nativeHooks(settings) {
  const hooks = isRecord(settings) ? settings.hooks : undefined;
  const entries = isRecord(hooks) ? listOf(hooks.PreToolUse) : [];
  return entries
    .filter((value) => isRecord(value))
    .filter((entry) => entry.matcher === FAMILY)
    .flatMap((entry) => listOf(entry.hooks).filter((value) => isRecord(value)))
    .filter(
      (hook) =>
        typeof hook.command === "string" && hook.command.includes(ENTRY) && hook.command.endsWith(" agent-policy")
    );
}

const settingsText = readFileSync(path.join(repo, ".commandcode/settings.json"), "utf8");
/** @type {unknown} */
const settings = JSON.parse(settingsText);
const nativeBindings = nativeHooks(settings);
const firstCommand = nativeBindings.at(0)?.command;
const nativeCommand = typeof firstCommand === "string" ? firstCommand : "";

/**
 * Builds the two disposable repositories A and B, each with its own policy, settings, and entry copy.
 * @returns {void}
 */
function buildFixtures() {
  for (const root of [a, b]) {
    for (const relative of [
      ".commandcode/hooks",
      "scripts",
      ".agents",
      ".git/objects",
      ".git/refs",
      "safe",
      "secrets",
    ]) {
      mkdirSync(path.join(root, relative), { recursive: true });
    }
    writeFileSync(path.join(root, ".git/HEAD"), "ref: refs/heads/main\n");
    writeFileSync(path.join(root, ".git/config"), "[core]\n\tbare = false\n\tworktree = ..\n");
    const top = spawnSync("git", ["--git-dir", path.join(root, ".git"), "-C", root, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      env,
    }).stdout.trim();
    assert.equal(realpathSync(top), root, "the fixture's top-level is not the fixture");
    for (const relative of ENTRY_COPIES) {
      copyInto(root, relative);
    }
    copyInto(root, "scripts/lib/command-code-policy-hook.mjs");
    copyLibrary(root);
    writeFileSync(
      path.join(root, ".agents/agent-policy.json"),
      JSON.stringify({ allowed_paths: [], protected_paths: ["**/secrets/**"] })
    );
    for (const relative of ["safe/item", "secrets/item"]) {
      writeFileSync(path.join(root, relative), "synthetic\n");
    }
    writeFileSync(path.join(root, ".commandcode/settings.json"), settingsText);
  }
  mkdirSync(path.join(a, "scripts"), { recursive: true });
  writeFileSync(path.join(a, "scripts/agent-policy-router.sh"), FAKE_ROUTER, { mode: EXECUTABLE });
  for (const root of [a, b]) {
    writeFileSync(path.join(root, "scripts/agent-policy-hook.sh"), FAKE_HOOK, { mode: EXECUTABLE });
  }
}

/** Builds the fixtures once for the cases below. */
let built = false;
/**
 * Builds the fixtures if they are not built yet.
 */
function ensureFixtures() {
  if (!built) {
    built = true;
    buildFixtures();
  }
}

/**
 * Calls the native registration, or the external router, with one read payload. Returns the parsed decision or null.
 * @param {string} target
 * @param {{ root?: string, external?: boolean }} [options]
 * @returns {{ hookSpecificOutput?: { permissionDecision?: string } } | null}
 */
function call(target, { root = a, external = false } = {}) {
  const payload = JSON.stringify({ cwd: a, tool_input: { absolute_path: target }, tool_name: "read_file" });
  const command = external
    ? ["/bin/bash", path.join(a, "scripts/agent-policy-router.sh"), "--scope", "external", "--harness", "commandcode"]
    : ["/bin/bash", "-c", nativeCommand];
  const run = spawnSync(command[0] ?? "", command.slice(1), { cwd: root, encoding: "utf8", env, input: payload });
  assert.equal(run.status, 0, run.stderr);
  if (run.stdout.trim() === "") {
    return null;
  }
  return run.stdout.includes('"permissionDecision":"deny"')
    ? { hookSpecificOutput: { permissionDecision: "deny" } }
    : { hookSpecificOutput: {} };
}

/**
 * How many times a fixture's evaluation hook ran.
 * @param {string} root
 * @returns {number}
 */
function evaluations(root) {
  const file = path.join(root, "evaluations");
  try {
    return readFileSync(file, "utf8").split("EVAL\n").length - 1;
  } catch {
    return 0;
  }
}

await test("the current native family registration is present once, fails closed, and times out at 30 seconds", () => {
  assert.equal(nativeBindings.length, 1, "current native family registration is missing or duplicated");
  assert.equal(nativeBindings.at(0)?.failClosed, true);
  assert.equal(nativeBindings.at(0)?.timeout, EXPECTED_TIMEOUT);
  assert.ok(new RegExp(FAMILY, "u").test("READ"), "the family pattern does not match its own tool names");
});

await test("the raw native payload reaches the router unchanged, with the trusted routing arguments", () => {
  ensureFixtures();
  writeFileSync(path.join(a, "scripts/agent-policy-router.sh"), FAKE_ROUTER, { mode: EXECUTABLE });
  const run = spawnSync("/bin/bash", ["-c", nativeCommand], { cwd: a, env, input: RAW_PAYLOAD, timeout: TIMEOUT_MS });
  assert.equal(run.status, 0, `agent-policy selector failed: exit ${String(run.status)}, ${String(run.stderr)}`);
  assert.ok(readFileSync(path.join(a, "raw")).equals(RAW_PAYLOAD), "native JSON bytes changed before router");
  assert.equal(
    readFileSync(path.join(a, "argv"), "utf8"),
    "--scope\nlocal\n--harness\ncommandcode\n",
    "trusted routing CLI differs"
  );
});

await test("an owned allow and an owned deny are evaluated once, in the owning fixture", () => {
  ensureFixtures();
  for (const root of [a, b]) {
    for (const relative of ROUTER_COPIES) {
      copyInto(root, relative);
    }
    copyLibrary(root);
  }
  assert.equal(call(path.join(a, "safe/item")), null);
  assert.equal(evaluations(a), ALLOWED_COUNT_BEFORE);
  assert.equal(evaluations(b), 0);
  assert.equal(call(path.join(a, "secrets/item"))?.hookSpecificOutput?.permissionDecision, "deny");
  assert.equal(evaluations(a), DENY_COUNT);
  assert.equal(evaluations(b), 0);
});

await test("a foreign physical owner is not guarded by the local owner, and the global route guards it once", () => {
  ensureFixtures();
  assert.equal(call(path.join(b, "secrets/item")), null);
  assert.equal(evaluations(a), DENY_COUNT);
  assert.equal(evaluations(b), 0, "local owner guarded a foreign destination");
  assert.equal(call(path.join(b, "secrets/item"), { external: true })?.hookSpecificOutput?.permissionDecision, "deny");
  assert.equal(evaluations(a), DENY_COUNT);
  assert.equal(evaluations(b), FOREIGN_COUNT, "global route did not guard the physical foreign owner once");
});

await test("the global route and the local owner each evaluate a safe path once, never twice", () => {
  ensureFixtures();
  assert.equal(call(path.join(a, "safe/item"), { external: true }), null);
  assert.equal(evaluations(a), DENY_COUNT, "global route duplicated local owner evaluation");
  assert.equal(evaluations(b), FOREIGN_COUNT, "global route duplicated local owner evaluation");
});
