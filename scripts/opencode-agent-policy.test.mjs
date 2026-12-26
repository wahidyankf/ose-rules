// Verify the OpenCode policy plugin against the host contract: setup registers one execute.before hook; a call that the
// repository policy endpoint denies throws before the tool runs; an allowed call runs; a call the endpoint cannot
// answer
// for is refused; and a copy outside the checkout judges the session directory the host reports, refusing every call
// when that directory is unknown. The fixture is a disposable checkout holding copies of the repository's policy files;
// the checkout under test is never written.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { initRepository, isolatedGitEnv } from "./lib/git-fixture.mjs";

for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) {
    Reflect.deleteProperty(process.env, name);
  }
}
Object.assign(process.env, isolatedGitEnv());

const REPO = path.resolve(import.meta.dirname, "..");
const SCRIPTS = path.join(REPO, "scripts");
const work = realpathSync(mkdtempSync(path.join(os.tmpdir(), "opencode-policy-")));
process.on("exit", () => {
  rmSync(work, { force: true, recursive: true });
});

const GUARD_FILES = [
  "agent-hippo-guard.mjs",
  "lib/hippo-guard.mjs",
  "lib/hippo-guard-json.mjs",
  "lib/hippo-guard-rules.mjs",
  "lib/hippo-guard-judge.mjs",
  "lib/hippo-guard-launchers.mjs",
  "lib/hippo-guard-tools.mjs",
  "lib/hippo-guard-text.mjs",
];
const POLICY_FILES = [
  "agent-policy-client.ts",
  "agent-policy-hook.sh",
  "agent-policy-router.sh",
  "agent-policy-router.mjs",
  "agent-policy-endpoint.mjs",
  "agent-secret-guard.mjs",
  "lib/agent-policy-router.mjs",
  "lib/agent-policy-endpoint.mjs",
  "lib/secret-guard.mjs",
  ...GUARD_FILES,
];
initRepository(work, { ceiling: work });
mkdirSync(path.join(work, "scripts/lib"), { recursive: true });
mkdirSync(path.join(work, ".agents"), { recursive: true });
mkdirSync(path.join(work, ".opencode/plugins"), { recursive: true });
mkdirSync(path.join(work, "a/b"), { recursive: true });
for (const file of POLICY_FILES) {
  copyFileSync(path.join(SCRIPTS, file), path.join(work, "scripts", file));
}
copyFileSync(path.join(REPO, ".agents/agent-policy.json"), path.join(work, ".agents/agent-policy.json"));
writeFileSync(path.join(work, "package.json"), '{"type":"module"}\n');
const pluginSource = path.join(REPO, ".opencode/plugins/agent-policy.ts");
if (!readFileSync(pluginSource, "utf8")) {
  throw new Error("the OpenCode policy plugin is missing");
}
// The checkout copy runs under .opencode/plugins. The same file under a directory outside it runs as the external copy;
// its relative imports still reach $work/scripts because the copy sits two directories below $work.
const checkoutPlugin = path.join(work, ".opencode/plugins/agent-policy.ts");
const externalPlugin = path.join(work, "a/b/agent-policy.ts");
copyFileSync(pluginSource, checkoutPlugin);
copyFileSync(pluginSource, externalPlugin);

/**
 * A property of a module or export, as the plugin's host reads it, or undefined when the value has none.
 * @param {unknown} value - the object that holds the property
 * @param {string} key - the property's name
 * @returns {unknown} the property
 */
function fieldOf(value, key) {
  /** @type {unknown} */
  const found = typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  return found;
}

/**
 * A property of a module or export, as the plugin's host reads it.
 * @param {unknown} value - the object that holds the property
 * @param {string} key - the property's name
 * @returns {Function} the property, which the caller checks to be a function
 */
function functionField(value, key) {
  /** @type {unknown} */
  const found = typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  if (typeof found !== "function") {
    throw new TypeError(`the plugin has no ${key}`);
  }
  return found;
}

/**
 * Calls a function the plugin exports, with its own receiver, and returns what it gives back.
 * @param {Function} target - the function to call
 * @param {unknown} receiver - the value bound as this
 * @param {unknown[]} args - the arguments
 * @returns {Promise<unknown>} the result
 */
async function invoke(target, receiver, args) {
  /** @type {unknown} */
  const result = Reflect.apply(target, receiver, args);
  return result;
}

/**
 * A host context that records the hook the plugin registers and the dispose call.
 * @param {unknown} location
 * @returns {{ context: object, hooks: Array<{ name: string, run: (call: object) => Promise<void> }>, disposed:
 * string[] }}
 */
function fakeHost(location) {
  /** @type {Array<{ name: string, run: (call: object) => Promise<void> }>} */
  const hooks = [];
  /** @type {string[]} */
  const disposed = [];
  /**
   * Registers a hook with the host and returns the handle that disposes it.
   * @param {string} name - the hook's event name
   * @param {(call: object) => Promise<void>} run - the hook
   * @returns {Promise<{ dispose: () => Promise<void> }>}
   */
  const hookRegistration = async (name, run) => {
    hooks.push({ name, run });
    return {
      dispose: async () => {
        disposed.push(name);
      },
    };
  };
  const context = {
    ...(location === undefined ? {} : { location }),
    tool: {
      hook: hookRegistration,
    },
  };
  return { context, disposed, hooks };
}

/**
 * Runs the plugin's setup against a host context, and returns the hook it registered.
 * @param {string} pluginPath
 * @param {unknown} location
 * @returns {Promise<{ run: (call: object) => Promise<void>, cleanup: () => Promise<void>, disposed: string[] }>}
 */
async function setupHook(pluginPath, location) {
  /** @type {unknown} */
  const imported = await import(pathToFileURL(pluginPath).href);
  const exported = fieldOf(imported, "default");
  const setup = functionField(exported, "setup");
  const host = fakeHost(location);
  const cleanup = await invoke(setup, exported, [host.context]);
  assert.equal(host.hooks.length, 1);
  assert.equal(host.hooks[0]?.name, "execute.before");
  const [hook] = host.hooks;
  assert.ok(hook);
  return {
    cleanup: async () => {
      if (typeof cleanup !== "function") {
        throw new TypeError("the plugin returned no cleanup function");
      }
      await invoke(cleanup, undefined, []);
    },
    disposed: host.disposed,
    run: hook.run,
  };
}

/**
 * Runs the hook and reports allow, or the block message the host would report for a refused call.
 * @param {(call: object) => Promise<void>} run
 * @param {string} tool - the host's tool name
 * @param {object} input - the tool's input
 * @returns {Promise<string>}
 */
async function outcome(run, tool, input) {
  try {
    await run({ callID: "call_contract", input, sessionID: "ses_contract", tool });
    return "allow";
  } catch (error) {
    return `block: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** @type {Array<[string, object]>} */
const protectedCalls = [
  ["shell", { command: "cat secrets/policy-probe.txt" }],
  ["read", { filePath: path.join(work, "secrets/policy-probe.txt") }],
  ["shell", { command: "git status | cat secrets/policy-probe.txt" }],
  ["shell", { command: "git ls-files | xargs cat secrets/policy-probe.txt" }],
];
const PLAIN_TOOL = "shell";
const PLAIN_INPUT = { command: "ls" };

await test("the checkout copy refuses each protected call and allows a plain shell command", async () => {
  const local = await setupHook(checkoutPlugin, { directory: work });
  const verdicts = await Promise.all(protectedCalls.map(([tool, input]) => outcome(local.run, tool, input)));
  for (const [index, verdict] of verdicts.entries()) {
    assert.notEqual(verdict, "allow", JSON.stringify(protectedCalls[index]));
  }
  assert.equal(await outcome(local.run, PLAIN_TOOL, PLAIN_INPUT), "allow");
});

await test("the external copy allows a plain shell command in the session directory the host reports", async () => {
  const external = await setupHook(externalPlugin, { directory: work });
  assert.equal(await outcome(external.run, PLAIN_TOOL, PLAIN_INPUT), "allow");
});

const UNKNOWN_LOCATIONS = [
  { label: "no location", location: undefined },
  { label: "location without directory", location: {} },
  { label: "empty directory", location: { directory: "" } },
];
await Promise.all(
  UNKNOWN_LOCATIONS.map(({ label, location }) =>
    test(`the external copy refuses every call when the session directory is unknown: ${label}`, async () => {
      const unknown = await setupHook(externalPlugin, location);
      assert.match(await outcome(unknown.run, PLAIN_TOOL, PLAIN_INPUT), /session directory/u);
    })
  )
);

await test("the checkout copy judges the checkout even when the host reports no session directory", async () => {
  const withoutLocation = await setupHook(checkoutPlugin, undefined);
  assert.equal(await outcome(withoutLocation.run, PLAIN_TOOL, PLAIN_INPUT), "allow");
});

await test("an empty endpoint answer is no decision, which the host reads as allow", async () => {
  const routerPath = path.join(work, "scripts/agent-policy-router.sh");
  const routerText = readFileSync(routerPath, "utf8");
  writeFileSync(routerPath, "#!/usr/bin/env bash\ncat >/dev/null\n");
  try {
    const silent = await setupHook(checkoutPlugin, { directory: work });
    assert.equal(await outcome(silent.run, PLAIN_TOOL, PLAIN_INPUT), "allow");
  } finally {
    writeFileSync(routerPath, routerText);
  }
});

await test("with the endpoint missing the checkout copy refuses every call and disposes its hook once", async () => {
  const local = await setupHook(checkoutPlugin, { directory: work });
  const routerPath = path.join(work, "scripts/agent-policy-router.sh");
  const routerText = readFileSync(routerPath, "utf8");
  rmSync(routerPath);
  try {
    assert.notEqual(await outcome(local.run, PLAIN_TOOL, PLAIN_INPUT), "allow");
  } finally {
    writeFileSync(routerPath, routerText);
  }
  await local.cleanup();
  assert.equal(local.disposed.length, 1);
});
