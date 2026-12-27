import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  admissionClass,
  executionDirectory,
  mapNativeDocument,
  mapNativePayload,
  parseDocuments,
  runCommandCodePolicyHook,
} from "./command-code-policy-hook.mjs";

const work = mkdtempSync(path.join(os.tmpdir(), "cc-unit-"));
const root = path.join(work, "repo");
const workdir = path.join(work, "session");
const hookDirectory = path.join(root, ".commandcode/hooks");
const EXIT_REFUSED = 2;
const EXIT_NINE = 9;
const TWELVE = 12;
const FIVE = 5;
const SIX = 6;
const EXIT_FOUR = 4;
const CALLS = 2;
const ENV = { PATH: "/usr/bin" };
const OK = Object.freeze({ status: 0, stderr: "", stdout: "" });
const readFile = JSON.stringify({ tool_input: { absolute_path: path.join(workdir, "a.md") }, tool_name: "read_file" });
mkdirSync(workdir, { recursive: true });

process.on("exit", () => {
  rmSync(work, { force: true, recursive: true });
});

/**
 * One recorded call to a fake command.
 * @typedef {{ program: string, args: readonly string[], options: { cwd?: string, env?: NodeJS.ProcessEnv, input?: string } }} Recorded
 */

/**
 * Fake commands: each capture takes the next queued result, and each call is recorded.
 * @param {Array<{ status: number, stdout: string, stderr: string }>} [results]
 * @param {number} [inheritStatus]
 * @returns {{ captured: Recorded[], inherited: Recorded[], commands: import("./command-code-policy-hook.mjs").Commands }}
 */
function fakeCommands(results = [], inheritStatus = 0) {
  /** @type {Recorded[]} */
  const captured = [];
  /** @type {Recorded[]} */
  const inherited = [];
  const queue = [...results];
  return {
    captured,
    commands: {
      capture: async (program, args, options = {}) => {
        captured.push({ args, options, program });
        return queue.shift() ?? OK;
      },
      inherit: (program, args, options = {}) => {
        inherited.push({ args, options, program });
        return inheritStatus;
      },
    },
    inherited,
  };
}

/**
 * The streams a test records, as one typed value.
 * @typedef {{ err: string[], out: string[], io: { err: (text: string) => void, out: (text: string) => void } }} Recorder
 */

/**
 * Creates a recorder for the error and output streams.
 * @returns {Recorder}
 */
function recorder() {
  /** @type {string[]} */
  const err = [];
  /** @type {string[]} */
  const out = [];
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

/**
 * Tells whether a value is a plain object.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The tool input of a mapped call, as an object a test reads fields from.
 * @param {Record<string, unknown> | undefined} call
 * @returns {Record<string, unknown>}
 */
function inputOf(call) {
  const input = call?.tool_input;
  return isRecord(input) ? input : {};
}

/**
 * Runs the hook with a payload and a policy, over fake commands.
 * @param {{ policy?: string, payload: string, results?: Array<{ status: number, stdout: string, stderr: string }>, dir?: string, inheritStatus?: number }} options
 * @returns {Promise<{ status: number, err: string[], out: string[], captured: Recorded[], inherited: Recorded[] }>}
 */

/**
 * A Bash-call payload with the given workdir value.
 * @param {unknown} value
 * @returns {string}
 */
function bashPayload(value) {
  return JSON.stringify({ tool_input: { command: "ls", workdir: value }, tool_name: "shell_command" });
}

/**
 * Runs the hook with a payload and a policy, over fake commands.
 * @param {{ policy?: string, payload: string, results?: Array<{ status: number, stdout: string, stderr: string }>, dir?: string, inheritStatus?: number }} options
 * @returns {Promise<{ status: number, err: string[], out: string[], captured: Recorded[], inherited: Recorded[] }>}
 */
async function runHook({ policy, payload, results, dir = hookDirectory, inheritStatus }) {
  const fake = fakeCommands(results, inheritStatus);
  const seen = recorder();
  const status = await runCommandCodePolicyHook({
    args: policy === undefined ? [] : [policy],
    commands: fake.commands,
    env: ENV,
    hookDirectory: dir,
    io: seen.io,
    readStdin: () => payload,
    root,
  });
  return { captured: fake.captured, err: seen.err, inherited: fake.inherited, out: seen.out, status };
}

/**
 * The status a hook run exits with.
 * @param {{ policy?: string, payload: string, results?: Array<{ status: number, stdout: string, stderr: string }>, dir?: string, inheritStatus?: number }} options
 * @returns {Promise<number>}
 */
async function statusOf(options) {
  const { status } = await runHook(options);
  return status;
}

await test("the hook refuses without exactly one policy argument", async () => {
  assert.equal(await statusOf({ payload: "" }), EXIT_REFUSED);
  assert.equal(
    await runCommandCodePolicyHook({ args: ["a", "b"], hookDirectory, readStdin: () => "", root }),
    EXIT_REFUSED
  );
});

await test("agent-policy runs the router with the local scope, and the external scope for the external layout", async () => {
  const local = await runHook({ inheritStatus: EXIT_FOUR, payload: "", policy: "agent-policy" });
  assert.equal(local.status, EXIT_FOUR);
  assert.deepEqual(local.inherited[0]?.args, [
    path.join(root, "scripts/agent-policy-router.sh"),
    "--scope",
    "local",
    "--harness",
    "commandcode",
  ]);
  const external = await runHook({ dir: path.join(root, "commandcode/hooks"), payload: "", policy: "agent-policy" });
  assert.equal(external.inherited.at(0)?.args[2], "external");
});

await test("ensure-hooks runs its script with inherited streams, and an unknown policy is refused", async () => {
  const ensure = await runHook({ inheritStatus: 0, payload: "", policy: "ensure-hooks" });
  assert.deepEqual(ensure.inherited[0]?.args, [path.join(root, "scripts/ensure-hooks.sh")]);
  assert.equal(await statusOf({ payload: "", policy: "unknown" }), EXIT_REFUSED);
});

await test("a payload that is not JSON is refused with its message, and an empty payload is allowed", async () => {
  const bad = await runHook({ payload: "{not json", policy: "block-env-file-access" });
  assert.equal(bad.status, EXIT_REFUSED);
  assert.deepEqual(bad.err, ["Invalid Command Code hook payload.\n"]);
  assert.equal(await statusOf({ payload: "", policy: "block-env-file-access" }), 0);
});

await test("a delegated policy runs its script with the payload, the project directory, and no output allows", async () => {
  const run = await runHook({ payload: readFile, policy: "block-env-file-access", results: [OK] });
  assert.equal(run.status, 0);
  assert.deepEqual(run.captured[0]?.args, [path.join(root, ".claude/hooks/block-env-file-access.sh")]);
  assert.equal(run.captured.at(0)?.program, "bash");
  assert.equal(run.captured.at(0)?.options.env?.CLAUDE_PROJECT_DIR, root);
  assert.equal(run.captured.at(0)?.options.cwd, process.cwd());
  assert.ok(run.captured.at(0)?.options.input?.includes('"tool_name":"Read"'));
});

await test("the external layout reads its delegates from claude/hooks, and check-rule-change runs under this Node", async () => {
  const external = await runHook({
    dir: path.join(root, "commandcode/hooks"),
    payload: readFile,
    policy: "remind-rules-propagation",
  });
  assert.deepEqual(external.captured.at(0)?.args, [path.join(root, "claude/hooks/remind-rules-propagation.sh")]);
  const rule = await runHook({ payload: readFile, policy: "check-rule-change" });
  assert.equal(rule.captured.at(0)?.program, process.execPath);
  assert.deepEqual(rule.captured.at(0)?.args, [path.join(root, "scripts/check-rule-change.mjs"), "hook"]);
});

await test("a Bash call runs in its workdir, which must be an existing directory, and a missing one is refused", async () => {
  const inside = await runHook({ payload: bashPayload(workdir), policy: "require-hippo-boundary", results: [OK] });
  assert.equal(inside.captured.at(0)?.options.cwd, workdir);
  assert.equal(
    await statusOf({ payload: bashPayload(path.join(work, "absent")), policy: "require-hippo-boundary" }),
    EXIT_REFUSED
  );
  assert.equal(await statusOf({ payload: bashPayload(EXIT_NINE), policy: "require-hippo-boundary" }), EXIT_REFUSED);
  assert.equal(await statusOf({ payload: bashPayload({ a: 1 }), policy: "require-hippo-boundary" }), EXIT_REFUSED);
});

await test("a warm-cache push runs under the ephemeral HIPPO class, and a markdown edit under the transactional one", async () => {
  const push = JSON.stringify({ tool_input: { command: "git push origin x" }, tool_name: "shell_command" });
  const pushed = await runHook({ payload: push, policy: "warm-cache-before-push", results: [OK] });
  assert.deepEqual(pushed.captured.at(0)?.args.slice(0, SIX), [
    "run",
    "--class",
    "ephemeral",
    "--resource-tier",
    "standard",
    "--disk-path",
  ]);
  assert.equal(pushed.captured.at(0)?.program, path.join(root, "hippo"));
  const markdown = JSON.stringify({ tool_input: { file_path: "x.md" }, tool_name: "write_file" });
  const formatted = await runHook({ payload: markdown, policy: "format-lint-markdown", results: [OK] });
  assert.ok(formatted.captured.at(0)?.args.includes("transactional"));
  const plainPayload = JSON.stringify({ tool_input: { file_path: "x.ts" }, tool_name: "write_file" });
  const plain = await runHook({ payload: plainPayload, policy: "format-lint-markdown", results: [OK] });
  assert.equal(plain.captured.at(0)?.program, "bash");
});

await test("a failing delegate ends the run with its status and relays its standard error", async () => {
  const run = await runHook({
    payload: readFile,
    policy: "block-env-file-access",
    results: [{ status: EXIT_NINE, stderr: "boom\n", stdout: "partial" }],
  });
  assert.equal(run.status, EXIT_NINE);
  assert.deepEqual(run.err, ["boom\n"]);
  assert.deepEqual(run.out, []);
});

await test("the first call that returns a decision ends the run; calls that return nothing let the next call decide", async () => {
  const two = JSON.stringify({ tool_input: { paths: ["a.md", "b.md"] }, tool_name: "read_multiple_files" });
  const decided = await runHook({
    payload: two,
    policy: "block-env-file-access",
    results: [
      { status: 0, stderr: "", stdout: "\n\n" },
      { status: 0, stderr: "", stdout: '{"deny":true}\n\n' },
    ],
  });
  assert.equal(decided.status, 0);
  assert.deepEqual(decided.out, ['{"deny":true}\n']);
  assert.equal(decided.captured.length, CALLS);
  const silent = await runHook({ payload: two, policy: "block-env-file-access" });
  assert.equal(silent.status, 0);
  assert.deepEqual(silent.out, []);
});

await test("the mapped payloads are the documents a stream holds, and an empty stream maps to nothing", () => {
  assert.deepEqual(mapNativePayload(""), []);
  assert.deepEqual(mapNativePayload(" \n\t "), []);
  assert.equal(
    mapNativePayload('{"tool_name":"read_file","tool_input":{"path":"a"}} {"tool_name":"edit_file"}').length,
    CALLS
  );
});

await test("parseDocuments reads objects, arrays, strings, and scalars in sequence, and refuses what is not JSON", () => {
  assert.deepEqual(parseDocuments(String.raw`{"a":"x}\"y"} [1,{"b":[2]}] "s\"t" 5 true`), [
    { a: 'x}"y' },
    [1, { b: [CALLS] }],
    's"t',
    FIVE,
    true,
  ]);
  assert.throws(() => parseDocuments("{"), SyntaxError);
  assert.throws(() => parseDocuments("}"), SyntaxError);
});

await test("a shell call joins its arguments, quoting any that is not a plain word", () => {
  const [call] = mapNativeDocument({
    cwd: "/x",
    tool_input: { args: ["a b", "plain", "it's"], command: "printf" },
    tool_name: "shell_command",
  });
  assert.equal(inputOf(call).command, String.raw`printf 'a b' plain 'it'\''s'`);
  assert.equal(inputOf(call).workdir, "/x");
  const [defaults] = mapNativeDocument({ tool_input: { args: 0, command: false }, tool_name: "shell_command" });
  assert.equal(inputOf(defaults).command, "");
  assert.equal(inputOf(defaults).workdir, null);
});

await test("a shell call takes its workdir from the first named field, and its arguments from a list or an object", () => {
  const [byCwd] = mapNativeDocument({ tool_input: { cwd: "/c", directory: "/d" }, tool_name: "shell_command" });
  assert.equal(inputOf(byCwd).workdir, "/c");
  const [byDirectory] = mapNativeDocument({
    tool_input: { directory: "/d", workdir: "/w" },
    tool_name: "shell_command",
  });
  assert.equal(inputOf(byDirectory).workdir, "/d");
  const [byWorkdir] = mapNativeDocument({ tool_input: { workdir: "/w" }, tool_name: "shell_command" });
  assert.equal(inputOf(byWorkdir).workdir, "/w");
  const [byObject] = mapNativeDocument({
    tool_input: { args: { one: "x" }, command: "echo" },
    tool_name: "shell_command",
  });
  assert.equal(inputOf(byObject).command, "echo x");
  const [emptyObject] = mapNativeDocument({ tool_input: { args: {}, command: "echo" }, tool_name: "shell_command" });
  assert.equal(inputOf(emptyObject).command, "echo");
  const [nullArgs] = mapNativeDocument({ tool_input: { args: null, command: "echo" }, tool_name: "shell_command" });
  assert.equal(inputOf(nullArgs).command, "echo");
  const [emptyString] = mapNativeDocument({ tool_input: { args: "", command: "echo" }, tool_name: "shell_command" });
  assert.equal(inputOf(emptyString).command, "echo");
  const [withDocumentCwd] = mapNativeDocument({ cwd: "/top", tool_name: "shell_command" });
  assert.equal(inputOf(withDocumentCwd).workdir, "/top");
});

await test("a shell call refuses arguments and commands that a jq program would reject", () => {
  const refused = [
    { command: EXIT_NINE },
    { args: "text", command: "echo" },
    { args: EXIT_FOUR - 1 + 1, command: "echo" },
    { args: true, command: "echo" },
    { args: [{ nested: true }], command: "echo" },
    "not-an-object-input",
    "text",
  ];
  for (const input of refused) {
    assert.throws(() => mapNativeDocument({ tool_input: input, tool_name: "shell_command" }), Error);
  }
});

await test("a multi-file read maps one call per path, wraps a single path, and maps none for no path", () => {
  const many = mapNativeDocument({ tool_input: { paths: ["a", "b"] }, tool_name: "read_multiple_files" });
  assert.deepEqual(
    many.map((call) => inputOf(call).file_path),
    ["a", "b"]
  );
  const single = mapNativeDocument({ tool_input: { file_paths: "c" }, tool_name: "read_multiple_files" });
  assert.deepEqual(
    single.map((call) => inputOf(call).file_path),
    ["c"]
  );
  const onePath = mapNativeDocument({ tool_input: { file_path: "d" }, tool_name: "read_multiple_files" });
  assert.deepEqual(
    onePath.map((call) => inputOf(call).file_path),
    ["d"]
  );
  assert.deepEqual(mapNativeDocument({ tool_input: { paths: false }, tool_name: "read_multiple_files" }), []);
  assert.deepEqual(mapNativeDocument({ tool_name: "read_multiple_files" }), []);
});

await test("other tools map their file from the first named field, or to null when none is named", () => {
  const [absolute] = mapNativeDocument({ tool_input: { absolute_path: "/a" }, tool_name: "read_file" });
  assert.equal(inputOf(absolute).file_path, "/a");
  const [fromPath] = mapNativeDocument({ tool_input: { path: "/p" }, tool_name: "write_file" });
  assert.equal(fromPath?.tool_name, "Write");
  assert.equal(inputOf(fromPath).file_path, "/p");
  const [none] = mapNativeDocument({ tool_name: "grep" });
  assert.equal(none?.tool_name, "Read");
  assert.equal(inputOf(none).file_path, null);
  const [unknown] = mapNativeDocument({ tool_input: { file_path: "/f" }, tool_name: "custom_tool" });
  assert.equal(unknown?.tool_name, "custom_tool");
});

await test("a payload without a tool name, or that is not an object, is refused", () => {
  assert.throws(() => mapNativeDocument({}), Error);
  assert.throws(() => mapNativeDocument({ tool_name: EXIT_NINE }), Error);
  assert.throws(() => mapNativeDocument(null), Error);
  assert.throws(() => mapNativeDocument(["read_file"]), Error);
});

await test("executionDirectory names the workdir of a Bash call only, as text a shell could enter", () => {
  assert.equal(executionDirectory({ tool_input: { workdir: "/w" }, tool_name: "Read" }), "");
  assert.equal(executionDirectory({ tool_input: "text", tool_name: "Bash" }), "");
  assert.equal(executionDirectory({ tool_input: { workdir: false }, tool_name: "Bash" }), "");
  assert.equal(executionDirectory({ tool_input: { workdir: "/w" }, tool_name: "Bash" }), "/w");
  assert.equal(executionDirectory({ tool_input: { workdir: TWELVE }, tool_name: "Bash" }), "12");
  assert.equal(executionDirectory({ tool_input: { workdir: true }, tool_name: "Bash" }), "true");
  assert.equal(executionDirectory({ tool_input: { workdir: [1] }, tool_name: "Bash" }), null);
});

await test("admissionClass gives a push its cache class on any command line, and a markdown file its class", () => {
  assert.equal(admissionClass("warm-cache-before-push", { tool_input: { command: "ls\n  git push" } }), "ephemeral");
  assert.equal(admissionClass("warm-cache-before-push", { tool_input: { command: "git status" } }), "");
  assert.equal(admissionClass("warm-cache-before-push", { tool_input: { command: EXIT_NINE } }), "");
  assert.equal(admissionClass("warm-cache-before-push", { tool_input: "x" }), "");
  assert.equal(admissionClass("format-lint-markdown", { tool_input: { file_path: "README.md" } }), "transactional");
  assert.equal(admissionClass("format-lint-markdown", { tool_input: { file_path: EXIT_NINE } }), "");
  assert.equal(admissionClass("block-env-file-access", { tool_input: { file_path: "a.md" } }), "");
});

await test("a refusal for a call without a delegated policy reads the standard input first", async () => {
  let reads = 0;
  const status = await runCommandCodePolicyHook({
    args: ["not-a-policy"],
    hookDirectory,
    readStdin: () => {
      reads += 1;
      return "";
    },
    root,
  });
  assert.equal(status, EXIT_REFUSED);
  assert.equal(reads, 1);
});
