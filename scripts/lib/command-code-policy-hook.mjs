// The Command Code policy adapter. A native pre-tool payload is mapped to the canonical shape the repository's policy
// delegates read (the jq program the shell wrapper used), then each mapped call goes to its delegate in the directory
// the tool will run in. The first delegate that returns a decision decides; a failing delegate ends the run with its
// status, as the shell wrapper did under errexit. scripts/command-code-policy-hook.mjs is the entry.
import { statSync } from "node:fs";
import path from "node:path";
import { capture, inheritSync, stdio, stripTrailingNewlines } from "./process.mjs";

const EXIT_OK = 0;
const EXIT_REFUSED = 2;
const ARGUMENT_COUNT = 1;
const DELEGATED = Object.freeze([
  "require-hippo-boundary",
  "block-env-file-access",
  "remind-rules-propagation",
  "warm-cache-before-push",
  "format-lint-markdown",
]);
const NATIVE_TOOLS = new Map([
  ["shell_command", "Bash"],
  ["read_file", "Read"],
  ["read_multiple_files", "Read"],
  ["read_directory", "Read"],
  ["grep", "Read"],
  ["glob", "Read"],
  ["write_file", "Write"],
  ["edit_file", "Edit"],
]);
const SAFE_ARGUMENT = /^[A-Za-z0-9_@%+=:,./-]+$/u;
const GIT_PUSH = /^\s*git\s+push\b/u;
const BLANKS = new Set([" ", "\t", "\n", "\r"]);
const INVALID_PAYLOAD = "Invalid Command Code hook payload.";
const DEFAULT_COMMANDS = Object.freeze({ capture, inherit: inheritSync });

/**
 * The commands a run uses. A test replaces them to reach the paths a healthy machine never hits.
 * @typedef {{ capture: typeof capture, inherit: typeof inheritSync }} Commands
 */

/**
 * One mapped call: the canonical object and the line of JSON the delegate reads.
 * @typedef {{ call: Record<string, unknown>, line: string }} MappedCall
 */

/**
 * What a run passes to each step of its delegate calls.
 * @typedef {{ commands: Commands, delegate: string[], env: NodeJS.ProcessEnv, io: typeof stdio, policy: string, root: string }} StepContext
 */

/** A native payload that the mapping rejects, as a jq error would. */
class InvalidPayloadError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "InvalidPayloadError";
  }
}

/**
 * Tells whether a value is a JSON object.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Tells whether jq would take a value: anything but null and false.
 * @param {unknown} value
 * @returns {boolean}
 */
function truthy(value) {
  return value !== undefined && value !== null && value !== false;
}

/**
 * The first value jq would take, or the last value when none is taken: jq's alternative operator.
 * @param {...unknown} values
 * @returns {unknown}
 */
function alternative(...values) {
  return values.find((value) => truthy(value)) ?? values.at(-1) ?? null;
}

/**
 * Quotes one argument the way jq's @sh does, leaving a plain word as it is.
 * @param {unknown} value
 * @returns {string}
 */
function shellArgument(value) {
  if (typeof value !== "string") {
    throw new InvalidPayloadError("argument is not a string");
  }
  return SAFE_ARGUMENT.test(value) ? value : `'${value.replaceAll("'", String.raw`'\''`)}'`;
}

/**
 * The index past the blanks that start at an index.
 * @param {string} text
 * @param {number} start
 * @returns {number}
 */
function skipBlanks(text, start) {
  let index = start;
  while (index < text.length && BLANKS.has(text.charAt(index))) {
    index += 1;
  }
  return index;
}

/**
 * Reads the end of one top-level JSON value that starts at an index, as jq's stream reader does.
 * @param {string} text
 * @param {number} start
 * @returns {number} the index just past the value
 */
function valueEnd(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let index = start;
  for (; index < text.length; index += 1) {
    const character = text.charAt(index);
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
    } else if (character === '"') {
      inString = true;
    } else if (character === "{" || character === "[") {
      depth += 1;
    } else if (character === "}" || character === "]") {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    } else if (depth === 0 && BLANKS.has(character)) {
      return index;
    }
  }
  return index;
}

/**
 * Splits a text into the JSON values it holds, in order, as jq reads a stream. A value that is not JSON throws.
 * @param {string} text
 * @returns {unknown[]}
 */
export function parseDocuments(text) {
  const documents = [];
  let index = skipBlanks(text, 0);
  while (index < text.length) {
    const end = valueEnd(text, index);
    /** @type {unknown} */
    const document = JSON.parse(text.slice(index, end));
    documents.push(document);
    index = skipBlanks(text, end);
  }
  return documents;
}

/**
 * The arguments a shell call takes from a native payload, as the jq program read them.
 * @param {unknown} value
 * @returns {unknown[]}
 */
function argumentList(value) {
  if (!value) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (isObject(value)) {
    return Object.values(value);
  }
  throw new InvalidPayloadError("arguments are not a list");
}

/**
 * The tool input as an object a mapping may extend: a missing or null input is an empty object.
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function inputObject(value) {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isObject(value)) {
    throw new InvalidPayloadError("tool input is not an object");
  }
  return { ...value };
}

/**
 * Maps a shell payload to its one canonical Bash call.
 * @param {Record<string, unknown>} document
 * @param {string} toolName
 * @param {Record<string, unknown>} input
 * @returns {Record<string, unknown>[]}
 */
function shellCalls(document, toolName, input) {
  input.workdir = alternative(input.cwd, input.directory, input.workdir, document.cwd);
  const base = truthy(input.command) ? input.command : "";
  if (typeof base !== "string") {
    throw new InvalidPayloadError("command is not a string");
  }
  const quoted = [];
  for (const argument of argumentList(input.args)) {
    quoted.push(shellArgument(argument));
  }
  input.command = quoted.length > 0 ? `${base} ${quoted.join(" ")}` : base;
  return [{ ...document, tool_input: input, tool_name: toolName }];
}

/**
 * Maps a multi-file read to one canonical Read call per path.
 * @param {Record<string, unknown>} document
 * @param {string} toolName
 * @param {Record<string, unknown>} input
 * @returns {Record<string, unknown>[]}
 */
function multiFileCalls(document, toolName, input) {
  const paths = alternative(input.paths, input.file_paths, input.file_path, []);
  /** @type {unknown[]} */
  const list = Array.isArray(paths) ? paths : [paths];
  const calls = [];
  for (const file of list) {
    calls.push({ ...document, tool_input: { ...input, file_path: file }, tool_name: toolName });
  }
  return calls;
}

/**
 * Maps one native payload to the canonical calls it stands for: one call, or one per path of a multi-file read.
 * @param {unknown} document
 * @returns {Record<string, unknown>[]}
 */
export function mapNativeDocument(document) {
  if (!isObject(document) || typeof document.tool_name !== "string") {
    throw new InvalidPayloadError("payload has no tool name");
  }
  const native = document.tool_name;
  const toolName = NATIVE_TOOLS.get(native) ?? native;
  const input = inputObject(document.tool_input);
  if (native === "shell_command") {
    return shellCalls(document, toolName, input);
  }
  if (native === "read_multiple_files") {
    return multiFileCalls(document, toolName, input);
  }
  input.file_path = alternative(input.absolute_path, input.file_path, input.path);
  return [{ ...document, tool_input: input, tool_name: toolName }];
}

/**
 * Maps a whole native payload text to the canonical calls the delegates read, each with its line of JSON. Throws when
 * the text is not a payload.
 * @param {string} text
 * @returns {MappedCall[]}
 */
export function mapNativePayload(text) {
  const mapped = [];
  for (const document of parseDocuments(text)) {
    for (const call of mapNativeDocument(document)) {
      mapped.push({ call, line: JSON.stringify(call) });
    }
  }
  return mapped;
}

/**
 * The directory a Bash call runs in, as the text a shell cd takes. Empty when the call names none.
 * @param {Record<string, unknown>} call
 * @returns {string | null} the directory, "" for none, or null when the workdir is not text a shell could enter
 */
export function executionDirectory(call) {
  if (call.tool_name !== "Bash" || !isObject(call.tool_input) || !truthy(call.tool_input.workdir)) {
    return "";
  }
  const { workdir } = call.tool_input;
  if (typeof workdir === "string") {
    return workdir;
  }
  return typeof workdir === "number" || typeof workdir === "boolean" ? String(workdir) : null;
}

/**
 * The admission class a mapped call needs: cache warming before a push, and formatting of a markdown file.
 * @param {string} policy
 * @param {Record<string, unknown>} call
 * @returns {string} the class, or "" when the call needs no admission
 */
export function admissionClass(policy, call) {
  const input = isObject(call.tool_input) ? call.tool_input : {};
  if (policy === "warm-cache-before-push") {
    const { command } = input;
    const pushes = typeof command === "string" && command.split("\n").some((line) => GIT_PUSH.test(line));
    return pushes ? "ephemeral" : "";
  }
  if (policy === "format-lint-markdown" && typeof input.file_path === "string" && input.file_path.endsWith(".md")) {
    return "transactional";
  }
  return "";
}

/**
 * Tells whether a path is an existing directory, following links, as cd would take it.
 * @param {string} target
 * @returns {boolean}
 */
function isDirectory(target) {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The delegate command a policy runs: its script, the external layout's from claude/hooks, or Node's rule check.
 * @param {string} policy
 * @param {string} root
 * @param {boolean} external
 * @returns {string[] | null} null for a policy this adapter does not delegate
 */
function delegateCommand(policy, root, external) {
  const source = path.join(root, external ? "claude/hooks" : ".claude/hooks");
  if (DELEGATED.includes(policy)) {
    return ["bash", path.join(source, `${policy}.sh`)];
  }
  if (policy === "check-rule-change") {
    return [process.execPath, path.join(root, "scripts/check-rule-change.mjs"), "hook"];
  }
  return null;
}

/**
 * The command one mapped call runs: its delegate, or the delegate under HIPPO for a call that needs admission.
 * @param {StepContext} context
 * @param {string} admission
 * @returns {string[]}
 */
function invocationFor(context, admission) {
  if (admission === "") {
    return context.delegate;
  }
  return [
    path.join(context.root, "hippo"),
    "run",
    "--class",
    admission,
    "--resource-tier",
    "standard",
    "--disk-path",
    context.root,
    "--",
    ...context.delegate,
  ];
}

/**
 * Runs the mapped calls in order: the first one that returns a decision ends the run with it, and a call that fails
 * ends the run with its status. A call that returns nothing lets the next one decide.
 * @param {MappedCall[]} calls
 * @param {number} index
 * @param {StepContext} context
 * @returns {Promise<number>}
 */
async function runCalls(calls, index, context) {
  const next = calls[index];
  if (next === undefined) {
    return EXIT_OK;
  }
  const directory = executionDirectory(next.call);
  if (directory === null || (directory !== "" && !isDirectory(directory))) {
    return EXIT_REFUSED;
  }
  const admission = admissionClass(context.policy, next.call);
  const [program = "", ...args] = invocationFor(context, admission);
  const result = await context.commands.capture(program, args, {
    cwd: directory === "" ? process.cwd() : directory,
    env: context.env,
    input: next.line,
  });
  if (result.stderr !== "") {
    context.io.err(result.stderr);
  }
  if (result.status !== EXIT_OK) {
    return result.status;
  }
  const output = stripTrailingNewlines(result.stdout);
  if (output !== "") {
    context.io.out(`${output}\n`);
    return EXIT_OK;
  }
  return runCalls(calls, index + 1, context);
}

/**
 * Refuses a call that names no delegated policy. The payload is read first, so the caller never writes into a closed
 * pipe, as the shell wrapper's standard input was always drained.
 * @param {() => string | Promise<string>} readStdin
 * @returns {Promise<number>}
 */
async function refuseUnread(readStdin) {
  await readStdin();
  return EXIT_REFUSED;
}

/**
 * Runs one native pre-tool call through the policy named by the registration. Returns the status the hook exits with.
 * @param {{ root: string, args: readonly string[], hookDirectory: string, readStdin: () => string | Promise<string>, io?: typeof stdio, commands?: Commands, env?: NodeJS.ProcessEnv }} options
 * @returns {Promise<number>}
 */
export async function runCommandCodePolicyHook({
  root,
  args,
  hookDirectory,
  readStdin,
  io = stdio,
  commands = DEFAULT_COMMANDS,
  env = process.env,
}) {
  if (args.length !== ARGUMENT_COUNT) {
    return refuseUnread(readStdin);
  }
  const [policy = ""] = args;
  // The external layout keeps its hooks in commandcode/hooks, and its delegates in claude/hooks.
  const external = path.resolve(hookDirectory) === path.join(root, "commandcode/hooks");
  if (policy === "agent-policy") {
    const scope = external ? "external" : "local";
    const router = path.join(root, "scripts/agent-policy-router.sh");
    return commands.inherit("/bin/bash", [router, "--scope", scope, "--harness", "commandcode"], { env });
  }
  if (policy === "ensure-hooks") {
    return commands.inherit("bash", [path.join(root, "scripts/ensure-hooks.sh")], { env });
  }
  const delegate = delegateCommand(policy, root, external);
  if (delegate === null) {
    return refuseUnread(readStdin);
  }
  let calls;
  try {
    calls = mapNativePayload(await readStdin());
  } catch {
    io.err(`${INVALID_PAYLOAD}\n`);
    return EXIT_REFUSED;
  }
  return runCalls(calls, 0, { commands, delegate, env: { ...env, CLAUDE_PROJECT_DIR: root }, io, policy, root });
}
