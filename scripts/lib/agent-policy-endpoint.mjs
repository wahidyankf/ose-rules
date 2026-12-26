// The repository policy endpoint. It normalizes one native invocation, applies the checkout's own secret policy, and
// runs
// the compute guard for a Bash call in a repository with a HIPPO lock. Its decision is one JSON line, or silence to
// allow.
// The command entry scripts/agent-policy-endpoint.mjs reads the command line and standard input for it.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { denial, isSerenaTool, normalizeEndpointInvocation } from "./agent-policy-router.mjs";
import { decide } from "./secret-guard.mjs";

/** The harnesses an adapter may name on the command line. */
const HARNESSES = new Set(["claude", "codex", "opencode", "commandcode", "muse"]);
/** The number of arguments a harness option takes: the flag and its value. */
const OPTION_COUNT = 2;
/** The envelope version of memory-transport invocations. */
const MEMORY_VERSION = 2;
/** Milliseconds the compute guard may run before its refusal stands. */
const GUARD_TIMEOUT_MS = 10_000;
/** Bytes in one kibibyte. */
const KIBIBYTE = 1024;
/** Largest output the compute guard may write, in bytes. */
const GUARD_MAX_BUFFER = KIBIBYTE * KIBIBYTE;

/**
 * @param {string} text
 * @returns {unknown}
 */
function parseJson(text) {
  /** @type {unknown} */
  const parsed = JSON.parse(text);
  return parsed;
}

/**
 * The harness an invocation names on the command line, or undefined when it names none.
 * @param {string[]} args - the arguments after the script path
 * @returns {string | undefined}
 */
function harnessOf(args) {
  if (args.length === 0) {
    return;
  }
  const [flag, name] = args;
  if (args.length !== OPTION_COUNT || flag !== "--harness" || name === undefined || !HARNESSES.has(name)) {
    throw new Error("Invalid harness");
  }
  return name;
}

/**
 * The compute guard's verdict on one Bash call: a refusal when the guard cannot run or fails, the guard's own deny
 * payload when it refuses, and undefined when it allows.
 * @param {string} root
 * @param {unknown} call
 * @returns {unknown}
 */
function computeGuardVerdict(root, call) {
  const native = path.join(root, ".claude/hooks/require-hippo-boundary.sh");
  const usesNative = existsSync(native);
  const delegate = usesNative ? native : path.join(root, "scripts/agent-hippo-guard.mjs");
  if (!existsSync(delegate)) {
    return denial("Repository compute guard is unavailable; tool refused.");
  }
  /** @type {import("node:child_process").SpawnSyncOptionsWithStringEncoding} */
  const options = {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    input: JSON.stringify(call),
    maxBuffer: GUARD_MAX_BUFFER,
    stdio: ["pipe", "pipe", "ignore"],
    timeout: GUARD_TIMEOUT_MS,
  };
  const child = usesNative
    ? spawnSync("/bin/bash", [delegate], options)
    : spawnSync(process.execPath, [delegate], options);
  if (child.error || child.status !== 0) {
    return denial("Repository compute guard failed; tool refused.");
  }
  return child.stdout.trim() ? parseJson(child.stdout) : undefined;
}

/**
 * The decision for an invocation, or undefined when the checkout allows it.
 * @param {string} root
 * @param {string[]} args
 * @param {() => string} readInput
 * @returns {unknown}
 */
function decisionOf(root, args, readInput) {
  const harness = harnessOf(args);
  const calls = normalizeEndpointInvocation(parseJson(readInput()));
  if (calls.length === 0) {
    throw new Error("Empty invocation batch");
  }
  const [first] = calls;
  // The proxy already owns semantic preflight, including non-namespace tool names.
  if (harness !== "opencode" && (first === undefined || isSerenaTool(first.native_tool_name))) {
    return;
  }
  const policy = parseJson(readFileSync(path.join(root, ".agents/agent-policy.json"), "utf8"));
  /** @type {Set<string>} */
  const seen = new Set();
  for (const call of calls) {
    if (call.repo_root !== root) {
      continue;
    }
    const key = `${call.target_kind ?? "dereference"}:${call.target_path ?? ""}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    // Namespace authority comes only from the strict internal decoder, never original tool_input flags.
    const decided = decide(call, policy, root, call.version === MEMORY_VERSION ? call.target_kind : "dereference");
    if (decided) {
      return decided;
    }
    if (call.tool_name !== "Bash" || !existsSync(path.join(root, "hippo.lock"))) {
      continue;
    }
    const verdict = computeGuardVerdict(root, call);
    if (verdict) {
      return verdict;
    }
  }
}

/**
 * The text the endpoint writes for one invocation: the decision as one JSON line, or nothing to allow.
 * @param {string | undefined} script - the endpoint's own script path, from which the checkout root is found
 * @param {string[]} args - the arguments after the script path
 * @param {() => string} readInput - reads the invocation from standard input
 * @returns {string}
 */
export function endpointOutput(script, args, readInput) {
  if (script === undefined) {
    throw new Error("The endpoint was started without a script path.");
  }
  const root = realpathSync(path.resolve(path.dirname(script), ".."));
  let result;
  try {
    result = decisionOf(root, args, readInput);
  } catch {
    result = denial("Repository policy could not normalize or evaluate this invocation; tool refused.");
  }
  return result ? `${JSON.stringify(result)}\n` : "";
}
