// Tests for agent-policy-client.ts, the transport the native adapters share. The router it runs is a bash script, so
// these tests run the real router for a checkout and fake routers for each answer the transport must refuse.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { invokePolicy, isRecord, isSerenaTool } from "./agent-policy-client.ts";
import { initRepository, isolatedGitEnv } from "./lib/git-fixture.mjs";

for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) {
    Reflect.deleteProperty(process.env, name);
  }
}
Object.assign(process.env, isolatedGitEnv());

/** The mode a fixture script takes, owner-executable and readable by others. */
const EXECUTABLE = 0o755;
/** How long a fake router that never answers runs, in milliseconds, before the transport refuses it. */
const SLOW_ROUTER_TIMEOUT_MS = 200;
/** The longest a refused slow router may take to be refused, in milliseconds. */
const REFUSAL_DEADLINE_MS = 4000;
/** The size of a payload too large for a pipe to take at once. */
const LARGE_PAYLOAD_LENGTH = 300_000;
/** The size of a router output above the transport's limit, in bytes. */
const OVERSIZED_OUTPUT_BYTES = 1_100_000;

const runRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "client-test-")));
process.on("exit", () => {
  rmSync(runRoot, { force: true, recursive: true });
});

const REFUSED = "Native policy transport failed; tool refused.";

/**
 * A fake router: a bash script that drains its input and then runs the given body.
 * @param {string} name - the router's name
 * @param {string} body - the shell lines after the input is read
 * @returns {string} the router's path
 */
function fakeRouter(name, body) {
  const file = path.join(runRoot, `${name}.sh`);
  writeFileSync(file, `#!/bin/bash\ncat >/dev/null\n${body}\n`);
  chmodSync(file, EXECUTABLE);
  return file;
}

/**
 * A fake router that does not read its input, so the transport's write meets a closed pipe.
 * @param {string} name - the router's name
 * @param {string} body - the shell lines the router runs
 * @returns {string} the router's path
 */
function silentRouter(name, body) {
  const file = path.join(runRoot, `${name}.sh`);
  writeFileSync(file, `#!/bin/bash\n${body}\n`);
  chmodSync(file, EXECUTABLE);
  return file;
}

/**
 * A payload for a directory.
 * @param {string} cwd - the directory
 * @returns {{ cwd: string, tool_name: string, tool_input: unknown }} the payload
 */
function payloadIn(cwd) {
  return { cwd, tool_input: { file_path: "README.md" }, tool_name: "Read" };
}

/** A directory outside every checkout, where the real router stays silent. */
const plain = path.join(runRoot, "plain");
mkdirSync(plain);

/**
 * The refusal reason a decision carries, or an empty text when it carries none.
 * @param {{ hookSpecificOutput: { permissionDecisionReason: string } } | undefined} decision - the decision
 * @returns {string} the reason
 */
function reasonOf(decision) {
  return decision?.hookSpecificOutput.permissionDecisionReason ?? "";
}

await test("a checkout whose endpoint is unavailable is refused by the real router's own decision", async () => {
  const checkout = path.join(runRoot, "checkout");
  initRepository(checkout, { ceiling: runRoot });
  mkdirSync(path.join(checkout, ".agents"), { recursive: true });
  writeFileSync(path.join(checkout, ".agents/agent-policy.json"), '{"protected_paths":[],"allowed_paths":[]}\n');
  const decision = await invokePolicy(payloadIn(checkout), "claude", "external");
  assert.equal(decision?.hookSpecificOutput.permissionDecision, "deny");
  assert.match(reasonOf(decision), /Destination policy endpoint is unavailable/u);
});

await test("the real router's silence is no decision", async () => {
  assert.equal(await invokePolicy(payloadIn(plain), "claude", "external"), undefined);
});

await test("a decision the router writes is returned with its fields", async () => {
  const router = fakeRouter(
    "allow",
    'printf \'%s\' \'{"hookSpecificOutput":{"permissionDecision":"ask","permissionDecisionReason":"why","extra":1}}\''
  );
  const decision = await invokePolicy(payloadIn(plain), "claude", "external", { router });
  assert.deepEqual(decision, {
    hookSpecificOutput: { permissionDecision: "ask", permissionDecisionReason: "why" },
  });
});

await test("an answer that is not JSON is refused", async () => {
  const router = fakeRouter("not-json", "printf 'not json'");
  const decision = await invokePolicy(payloadIn(plain), "claude", "global", { router });
  assert.equal(decision?.hookSpecificOutput.permissionDecision, "deny");
});

await test("an answer that is a list rather than an object is refused", async () => {
  const router = fakeRouter("list", "printf '[]'");
  assert.equal(reasonOf(await invokePolicy(payloadIn(plain), "claude", "global", { router })), REFUSED);
});

await test("an answer without a hook output object is refused", async () => {
  const router = fakeRouter("no-output", "printf '{\"other\":1}'");
  assert.equal(reasonOf(await invokePolicy(payloadIn(plain), "claude", "global", { router })), REFUSED);
});

await test("an answer whose decision is not a string is refused", async () => {
  const router = fakeRouter(
    "decision-type",
    'printf \'{"hookSpecificOutput":{"permissionDecision":1,"permissionDecisionReason":"x"}}\''
  );
  assert.equal(reasonOf(await invokePolicy(payloadIn(plain), "claude", "global", { router })), REFUSED);
});

await test("an answer whose reason is not a string is refused", async () => {
  const router = fakeRouter(
    "reason-type",
    'printf \'{"hookSpecificOutput":{"permissionDecision":"deny","permissionDecisionReason":2}}\''
  );
  assert.equal(reasonOf(await invokePolicy(payloadIn(plain), "claude", "global", { router })), REFUSED);
});

await test("an answer of a router that exits with an error is refused", async () => {
  const router = fakeRouter("exits", "exit 3");
  assert.equal(reasonOf(await invokePolicy(payloadIn(plain), "claude", "global", { router })), REFUSED);
});

await test("a router that runs past its time is refused", async () => {
  const router = fakeRouter("slow", "sleep 5");
  const started = Date.now();
  const decision = await invokePolicy(payloadIn(plain), "claude", "global", {
    router,
    timeoutMs: SLOW_ROUTER_TIMEOUT_MS,
  });
  assert.equal(reasonOf(decision), REFUSED);
  assert.ok(Date.now() - started < REFUSAL_DEADLINE_MS);
});

await test("a router that writes more than the output limit is refused", async () => {
  const router = fakeRouter("large", `head -c ${OVERSIZED_OUTPUT_BYTES} /dev/zero | tr '\\0' 'a'`);
  assert.equal(reasonOf(await invokePolicy(payloadIn(plain), "claude", "global", { router })), REFUSED);
});

await test("a router that exits without reading a payload larger than a pipe is refused", async () => {
  const router = silentRouter("early-exit", "sleep 1\nexit 0");
  const big = { ...payloadIn(plain), tool_input: { text: "x".repeat(LARGE_PAYLOAD_LENGTH) } };
  assert.equal(reasonOf(await invokePolicy(big, "claude", "global", { router })), REFUSED);
});

await test("a shell that cannot start is refused", async () => {
  const decision = await invokePolicy(payloadIn(plain), "claude", "global", { shell: path.join(runRoot, "no-shell") });
  assert.equal(reasonOf(decision), REFUSED);
});

await test("isRecord accepts an object and refuses a list, null and a scalar", () => {
  assert.equal(isRecord({}), true);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord("x"), false);
});

await test("isSerenaTool accepts a Serena name and refuses any other", () => {
  assert.equal(isSerenaTool("mcp__serena__find_symbol"), true);
  assert.equal(isSerenaTool("mcp__serena__find__symbol"), false);
  assert.equal(isSerenaTool("Bash"), false);
});
