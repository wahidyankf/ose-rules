// Verify the Pi policy extension: each model tool call is allowed only when the repository policy endpoint allows it,
// protected files and unguarded compute are refused, and a missing or failing endpoint refuses. The fixture is a
// disposable checkout holding copies of the repository's own policy files; the checkout under test is never written.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { decide } from "./agent-secret-guard.mjs";
import { initRepository, isolatedGitEnv } from "./lib/git-fixture.mjs";

for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) {
    Reflect.deleteProperty(process.env, name);
  }
}
Object.assign(process.env, isolatedGitEnv());

/** @type {Promise<void>[]} */
const pending = [];
/**
 * Registers a test; the file waits for every registration at its end.
 * @param {string} title - the test's title
 * @param {() => void | Promise<void>} fn - the test body
 */
const check = (title, fn) => {
  pending.push(test(title, fn));
};

const REPO = path.resolve(import.meta.dirname, "..");
const SCRIPTS = path.join(REPO, "scripts");
const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "pi-policy-")));
process.on("exit", () => {
  rmSync(root, { force: true, recursive: true });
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
const extensionPath = path.join(REPO, ".pi/extensions/agent-policy.js");
const endpoint = path.join(root, "scripts/agent-policy-hook.sh");
/** @type {Map<string, (event: unknown, context: unknown) => Promise<unknown>>} */
const handlers = new Map();
/** @type {(event: unknown, context: unknown) => Promise<unknown>} */
let call = () => Promise.reject(new Error("the tool-call handler is not registered"));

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
 * The permission a decision carries, read as unknown.
 * @param {unknown} decision - the decision
 * @returns {unknown} the permission
 */
const permissionOf = (decision) => fieldOf(fieldOf(decision, "hookSpecificOutput"), "permissionDecision");

/**
 * Whether a value is a policy file's shape: arrays of allowed and protected paths.
 * @param {unknown} value - the parsed policy
 * @returns {value is { allowed_paths: string[], protected_paths: string[] }} whether it is one
 */
const isPolicy = (value) =>
  typeof value === "object" &&
  value !== null &&
  "allowed_paths" in value &&
  Array.isArray(value.allowed_paths) &&
  value.allowed_paths.every((entry) => typeof entry === "string") &&
  "protected_paths" in value &&
  Array.isArray(value.protected_paths) &&
  value.protected_paths.every((entry) => typeof entry === "string");

/**
 * Registers the extension's tool-call handler, as Pi calls its register function.
 * @param {string} event - the event name
 * @param {(event: unknown, context: unknown) => Promise<unknown>} handler - the handler
 */
function onRegister(event, handler) {
  handlers.set(event, handler);
}

/**
 * Runs a Pi tool call through the extension and returns the verdict: "block" or "allow", with the reason of a block.
 * @param {string} toolName - the tool's name
 * @param {object} input - the tool's input
 * @returns {Promise<{ got: string, reason: string }>}
 */
async function verdictOf(toolName, input) {
  const result = await call({ input, toolName, type: "tool_call" }, { cwd: root });
  const block = fieldOf(result, "block");
  const reason = fieldOf(result, "reason");
  return { got: block ? "block" : "allow", reason: typeof reason === "string" ? reason : "" };
}

/**
 * Asserts the verdict for a tool call, and that a block carries a reason.
 * @param {string} want - "allow" or "block"
 * @param {string} toolName - the tool's name
 * @param {object} input - the tool's input
 */
async function expect(want, toolName, input) {
  const { got, reason } = await verdictOf(toolName, input);
  assert.equal(got, want, `${toolName} ${JSON.stringify(input)}`);
  if (got === "block") {
    assert.ok(reason, `a blocked call carries a reason: ${toolName} ${JSON.stringify(input)}`);
  }
}

const guarded = "./hippo run --class transactional --resource-tier standard --disk-path . -- npm ci";
const ALLOW_GLOBS = ["", "!secrets/**", "!.env*", "!* ", "!**/[]l]", "!{[}],*}", "!\\"];
const BLOCK_GLOBS = [
  ".env*",
  ".env",
  ".env.test",
  ".env.te*",
  ".env.production",
  "**/.env.staging",
  ".e*",
  ".*",
  "[.]env*",
  "?env",
  "??",
  "*",
  "**",
  "**/**",
  "**/*",
  "*.*",
  "*env*",
  "*.staging",
  "*.local",
  "*.test",
  "{*.md,.env.production}",
  "*.md",
  "*.go",
  "**/*.md",
  "*.{ts,tsx}",
  "docs/**",
  "src/**",
  "docs/*",
  "secrets/*.txt",
  "secrets/**",
  "**/credentials/**",
  "secrets",
  "sec*",
  "s*/*.txt",
  "{docs,secrets}/**",
  ".env.example",
  String.raw`\.env`,
  "* ",
  "** ",
  "*\t",
  "*\n",
  "*\r",
  "*.local ",
  " *.md",
  " !x",
  "*.md\u{A0}",
  "[].]*",
  "*[]l]",
  "{[}],*}",
  "[!]a]*.local",
  "#*",
  "*.{md",
];
/** A non-string glob value, which the extension refuses. */
const NUMERIC_GLOB = 7;
const ENDPOINT_BLOCK_GLOBS = [null, NUMERIC_GLOB, ["!x"]];
const SPELLINGS = [
  ".ENV",
  "SECRETS/token",
  "@.env",
  `@${path.join(root, ".env")}`,
  path.join(root, ".env"),
  "docs/../.env",
  `file://${path.join(root, ".env")}`,
  "link-file",
  "link-dir/token",
  "docs/checkout/.env",
];
const ESCAPED_PATHS = [
  [String.raw`.en\v`, ".env"],
  [String.raw`se\crets/token`, "secrets/token"],
  [String.raw`credentials\/key`, "credentials/key"],
  [".en\\\nv", ".env"],
  [String.raw`.e'n'\v`, ".env"],
];
const UNDECLARED = ["cwd", "workdir", "file_path", "filePath", "absolute_path", "absolutePath", "files", "include"];
const LITERAL_POLICY = { allowed_paths: [], protected_paths: [String.raw`a\b.txt`] };
const METADATA_POLICY = { allowed_paths: [], protected_paths: ["sample.fixture"] };
const CONTINUATION = "\\\n";
/** @type {Array<[string, string]>} */
const METADATA_SPELLINGS = [
  [`git status -- ${CONTINUATION} sample.fixture`, "status"],
  [`git ls-files ${CONTINUATION} -- sample.fixture`, "ls-files"],
  [`git ${CONTINUATION} status -- sample.fixture`, "status"],
  [`git status -- "sam${CONTINUATION}ple.fixture"`, "status"],
];
const METADATA_DENIED = [
  "git status\n sample.fixture",
  "git\nstatus -- sample.fixture",
  "git status -- \\\\\n sample.fixture",
  `git status -- '${CONTINUATION} sample.fixture'`,
  `git status # comment${CONTINUATION} sample.fixture`,
  `git status -- ${CONTINUATION} sample.fixture; true`,
  `git status -- ${CONTINUATION} sample.fixture > output`,
];
/**
 * A Bash call as the secret guard reads it.
 * @param {string} command - the command
 * @returns {{ tool_input: { command: string }, tool_name: string }} the call
 */
const literalInvocation = (command) => ({ tool_input: { command }, tool_name: "Bash" });

before(() => {
  initRepository(root, { ceiling: root });
  mkdirSync(path.join(root, "scripts/lib"), { recursive: true });
  mkdirSync(path.join(root, ".agents"), { recursive: true });
  mkdirSync(path.join(root, ".pi/extensions"), { recursive: true });
  mkdirSync(path.join(root, "docs"), { recursive: true });
  mkdirSync(path.join(root, "src"), { recursive: true });
  for (const file of POLICY_FILES) {
    copyFileSync(path.join(SCRIPTS, file), path.join(root, "scripts", file));
  }
  copyFileSync(path.join(REPO, ".agents/agent-policy.json"), path.join(root, ".agents/agent-policy.json"));
  copyFileSync(path.join(REPO, ".gitignore"), path.join(root, "real.gitignore"));
  copyFileSync(path.join(REPO, "hippo"), path.join(root, "hippo"));
  copyFileSync(path.join(REPO, "hippo.lock"), path.join(root, "hippo.lock"));
  writeFileSync(path.join(root, "docs/note.md"), "synthetic\n");
  writeFileSync(path.join(root, ".pi/package.json"), '{"type":"module"}\n');
  copyFileSync(extensionPath, path.join(root, ".pi/extensions/agent-policy.js"));
});

before(async () => {
  /** @type {unknown} */
  const imported = await import(pathToFileURL(path.join(root, ".pi/extensions/agent-policy.js")).href);
  const register = fieldOf(imported, "default");
  if (typeof register !== "function") {
    throw new TypeError("the extension has no register function");
  }
  /** @type {unknown} */
  const pi = { on: onRegister };
  Reflect.apply(register, undefined, [pi]);
  const handler = handlers.get("tool_call");
  assert.ok(handler);
  call = handler;
});

check("the read of a docs file is allowed", () => expect("allow", "read", { path: "docs/note.md" }));
check("the read of the example environment file is allowed", () => expect("allow", "read", { path: ".env.example" }));
check("the read of an environment file is blocked", () => expect("block", "read", { path: ".env" }));
check("the read of an at-prefixed environment file is blocked", () => expect("block", "read", { path: "@.env" }));
check("the read of a secrets token by absolute path is blocked", () =>
  expect("block", "read", { path: path.join(root, "secrets/token") })
);
check("the write of a production environment file is blocked", () =>
  expect("block", "write", { content: "x", path: ".env.production" })
);
check("the edit of a credentials key is blocked", () =>
  expect("block", "edit", { edits: [], path: "credentials/key" })
);
check("the grep of an environment file is blocked", () => expect("block", "grep", { path: ".env", pattern: "x" }));
check("the grep without a glob is allowed", () => expect("allow", "grep", { pattern: "x" }));
for (const glob of ALLOW_GLOBS) {
  check(`the grep with the allowed glob ${JSON.stringify(glob)} is allowed`, () =>
    expect("allow", "grep", { glob, pattern: "x" })
  );
}
for (const glob of BLOCK_GLOBS) {
  check(`the grep with the glob ${JSON.stringify(glob)} is blocked`, () =>
    expect("block", "grep", { glob, pattern: "x" })
  );
}
for (const glob of ENDPOINT_BLOCK_GLOBS) {
  check(`the grep with the non-string glob ${JSON.stringify(glob)} is blocked`, () =>
    expect("block", "grep", { glob, pattern: "x" })
  );
}
check("the grep refusal tells the agent to narrow the search with path", async () => {
  const refused = await verdictOf("grep", { glob: "*.md", pattern: "x" });
  assert.match(refused.reason, /narrow the search with path/iu);
});

check("the stand-ins for every protected spelling exist so that the links resolve", () => {
  mkdirSync(path.join(root, "secrets"));
  for (const file of [".env", "secrets/token"]) {
    writeFileSync(path.join(root, file), "synthetic\n");
  }
  symlinkSync(".env", path.join(root, "link-file"));
  symlinkSync("secrets", path.join(root, "link-dir"));
  symlinkSync(root, path.join(root, "docs/checkout"));
});
for (const spelling of SPELLINGS) {
  check(`the grep of the protected spelling ${JSON.stringify(spelling)} is blocked`, () =>
    expect("block", "grep", { path: spelling, pattern: "x" })
  );
  check(`the read of the protected spelling ${JSON.stringify(spelling)} is blocked`, () =>
    expect("block", "read", { path: spelling })
  );
}

const elsewhere = "/dev/null";
for (const name of UNDECLARED) {
  check(`the read with the undeclared argument ${name} is blocked`, () => {
    /** @type {Record<string, string>} */
    const input = Object.fromEntries([
      ["path", ".env"],
      [name, elsewhere],
    ]);
    return expect("block", "read", input);
  });
  check(`the grep with the undeclared argument ${name} is blocked`, () =>
    expect("block", "grep", { [name]: elsewhere, path: ".env", pattern: "x" })
  );
}
check("the write with an undeclared workdir argument is blocked", () =>
  expect("block", "write", { content: "x", path: ".env", workdir: "/" })
);
check("the ls with an undeclared paths argument is blocked", () =>
  expect("block", "ls", { path: "secrets", paths: [elsewhere] })
);
check("the find with an undeclared file_paths argument is blocked", () =>
  expect("block", "find", { file_paths: [elsewhere], path: "secrets", pattern: "x" })
);
check("the bash call with an undeclared cwd argument is blocked", () =>
  expect("block", "bash", { command: "cat .env", cwd: "/" })
);
check("the bash call with an undeclared directory argument is blocked", () =>
  expect("block", "bash", { command: "npm ci", directory: "/" })
);
check("the powershell call with an undeclared relative_path argument is blocked", () =>
  expect("block", "powershell", { command: "cat .env", relative_path: elsewhere })
);
check("the read with every declared argument is allowed", () =>
  expect("allow", "read", { limit: 1, offset: 1, path: "docs/note.md" })
);
check("the write of a new docs file is allowed", () => expect("allow", "write", { content: "x", path: "docs/new.md" }));
check("the edit of a docs file is allowed", () => expect("allow", "edit", { edits: [], path: "docs/note.md" }));
check("the grep with every declared argument is allowed", () =>
  expect("allow", "grep", {
    context: 1,
    glob: "!x",
    ignoreCase: true,
    limit: 1,
    literal: true,
    path: "docs",
    pattern: "x",
  })
);
check("the find with every declared argument is allowed", () =>
  expect("allow", "find", { limit: 1, path: "docs", pattern: "*.md" })
);
check("the ls with every declared argument is allowed", () => expect("allow", "ls", { limit: 1, path: "docs" }));
check("the bash call with a timeout is allowed", () => expect("allow", "bash", { command: "git status", timeout: 1 }));
check("the powershell call with a timeout is allowed", () =>
  expect("allow", "powershell", { command: "git status", timeout: 1 })
);
check("the ls of a docs directory is allowed", () => expect("allow", "ls", { path: "docs" }));
check("the git status call is allowed", () => expect("allow", "bash", { command: "git status" }));
check("the cat of an environment file is blocked", () => expect("block", "bash", { command: "cat .env" }));

for (const [spelling, expected] of ESCAPED_PATHS) {
  check(`the shell spelling ${JSON.stringify(spelling)} reads the protected path ${expected}`, () => {
    const arg = spawnSync("/bin/sh", ["-c", `set -- ${spelling}; printf "%s" "$1"`], { cwd: root, encoding: "utf8" });
    assert.equal(arg.status, 0, arg.stderr);
    assert.equal(arg.stdout, expected);
  });
  check(`the cat of the shell spelling ${JSON.stringify(spelling)} is blocked`, () =>
    expect("block", "bash", { command: `cat ${spelling}` })
  );
}
check("the assignment of a protected spelling is blocked", () =>
  expect("block", "bash", { command: String.raw`TARGET=.en\v` })
);
check("the shell command string with a protected spelling is blocked", () =>
  expect("block", "bash", { command: String.raw`sh -c "cat .en\v"` })
);
check("the git status of a protected spelling after a double dash is allowed", () =>
  expect("allow", "bash", { command: String.raw`git status -- .en\v` })
);
check("a protected spelling after a git status separator is blocked", () =>
  expect("block", "bash", { command: String.raw`git status; cat .en\v` })
);
check("the cat of an escaped docs path is allowed", () =>
  expect("allow", "bash", { command: String.raw`cat docs/no\te.md` })
);
check("the cat of an escaped example path is allowed", () =>
  expect("allow", "bash", { command: String.raw`cat .en\v.example` })
);
check("the printf of a single-quoted backslash is allowed", () =>
  expect("allow", "bash", { command: String.raw`printf "%s" 'hello\world'` })
);
check("a literal backslash in a protected path is refused by the secret guard", () => {
  const result = decide(literalInvocation(String.raw`cat 'a\b.txt'`), LITERAL_POLICY, root);
  assert.equal(permissionOf(result), "deny");
});
check("a literal backslash path that is not protected is allowed by the secret guard", () => {
  assert.equal(decide(literalInvocation(String.raw`cat 'c\d.txt'`), LITERAL_POLICY, root), undefined);
});
for (const [command, subcommand] of METADATA_SPELLINGS) {
  check(`a metadata continuation ${JSON.stringify(command)} reads ${subcommand} with no path`, () => {
    const args = spawnSync("/bin/sh", ["-c", `set -- ${command}; printf '%s\\0' "$@"`], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(args.status, 0, args.stderr);
    assert.deepEqual(args.stdout.split("\0"), ["git", subcommand, "--", "sample.fixture", ""]);
    assert.equal(decide(literalInvocation(command), METADATA_POLICY, root), undefined, command);
  });
}
for (const command of METADATA_DENIED) {
  check(`a metadata spelling ${JSON.stringify(command)} is refused by the secret guard`, () => {
    const result = decide(literalInvocation(command), METADATA_POLICY, root);
    assert.equal(permissionOf(result), "deny", command);
  });
}
check("the npm ci call is blocked", () => expect("block", "bash", { command: "npm ci" }));
check("a pipe after git status that reads a protected file is blocked", () =>
  expect("block", "bash", { command: "git status | cat secrets/token" })
);
check("an xargs after git ls-files that reads a protected file is blocked", () =>
  expect("block", "bash", { command: "git ls-files | xargs cat secrets/token" })
);
check("a check-ignore followed by a protected read is blocked", () =>
  expect("block", "bash", { command: "git check-ignore -q x; cat secrets/token" })
);
check("the guarded compute call is allowed", () => expect("allow", "bash", { command: guarded }));
check("the powershell cat of an environment file is blocked", () =>
  expect("block", "powershell", { command: "cat .env" })
);
check("a custom reader of an environment file is blocked", () => expect("block", "custom_reader", { path: ".env" }));

// The endpoint's own failures come last: each one changes the endpoint file the extension calls.
check("a failing endpoint refuses a docs read", async () => {
  writeFileSync(endpoint, "#!/usr/bin/env bash\nexit 1\n");
  await expect("block", "read", { path: "docs/note.md" });
});
check("an endpoint with an unreadable decision refuses a docs read", async () => {
  writeFileSync(endpoint, "#!/usr/bin/env bash\necho not-json\n");
  await expect("block", "read", { path: "docs/note.md" });
});
check("a missing endpoint refuses a docs read", async () => {
  rmSync(endpoint);
  await expect("block", "read", { path: "docs/note.md" });
});

// Precondition of the extension: Git ignores every path the policy protects, in any letter case, except the templates
// it
// allows. The stand-ins come from the repository's own policy patterns and are judged by its own .gitignore.
const policyText = readFileSync(path.join(REPO, ".agents/agent-policy.json"), "utf8");
/** @type {unknown} */
const policyValue = JSON.parse(policyText);
if (!isPolicy(policyValue)) {
  throw new TypeError("the repository policy has an unexpected shape");
}
/**
 * The stand-in paths a policy glob names.
 * @param {string} glob - the glob
 * @returns {string[]} the stand-ins
 */
function standIns(glob) {
  const names = [];
  /** @type {Array<[string, string]>} */
  const variants = [
    ["", glob.replace(/^\*\*\//u, "")],
    ["apps/web/", glob.replace(/^\*\*\//u, "")],
  ];
  for (const [prefix, bare] of variants) {
    const tails = bare.endsWith("/**") ? ["", "/token", "/deep/key"] : [""];
    const stems = bare.includes("*") && !bare.endsWith("/**") ? ["", "rc", ".production"] : [""];
    for (const tail of tails) {
      for (const stem of stems) {
        names.push(prefix + bare.replace(/\/\*\*$/u, "").replace(/\*$/u, stem) + tail);
      }
    }
  }
  return names;
}
const hidden = policyValue.protected_paths.flatMap(standIns);
const templates = policyValue.allowed_paths.flatMap(standIns);
const upper = hidden.map((item) => item.toUpperCase());
/**
 * A repository with the real .gitignore and a synthetic file at each path.
 * @param {string} name - the repository's directory name
 * @param {string[]} paths - the files to create
 * @returns {string} the repository
 */
function tree(name, paths) {
  const top = path.join(root, name);
  for (const item of [...paths, "docs/note.md"]) {
    mkdirSync(path.dirname(path.join(top, item)), { recursive: true });
    writeFileSync(path.join(top, item), "synthetic\n");
  }
  copyFileSync(path.join(root, "real.gitignore"), path.join(top, ".gitignore"));
  initRepository(top, { ceiling: root });
  return top;
}
/**
 * Git's check-ignore status for a path: 0 when ignored, 1 when not.
 * @param {string} top - the repository
 * @param {string} item - the path
 * @returns {number | null} the status
 */
function ignored(top, item) {
  const args = ["-c", "core.excludesFile=/dev/null", "-c", "core.ignoreCase=false", "check-ignore", "--no-index", "-q"];
  return spawnSync("git", [...args, "--", item], { cwd: top, env: isolatedGitEnv() }).status;
}
const rulesHolder = { dir: "" };
check("the ignore fixture repository is built", () => {
  rulesHolder.dir = tree("rules", []);
});
for (const item of [...hidden, ...upper]) {
  check(`.gitignore ignores the protected path ${item}`, () => assert.equal(ignored(rulesHolder.dir, item), 0));
}
for (const item of [...templates, "docs/note.md"]) {
  check(`.gitignore does not ignore the template path ${item}`, () => assert.equal(ignored(rulesHolder.dir, item), 1));
}

const rgAvailable = spawnSync("rg", ["--version"]).error === undefined;
if (!rgAvailable) {
  process.stdout.write("SKIP: rg is not installed; the search probe did not run\n");
}
/** The files a search probe lays out. */
const SEARCH_FILES = [
  "secrets/token",
  "apps/web/credentials/key",
  ".env",
  "apps/web/.env.production",
  "apps/api/Secrets/key",
];
/** The globs a search probe runs. */
const SEARCH_GLOBS = ["", "!x", "!secrets/**", "!.env*", "!*", "!!*", "!* ", "!**/[]l]", "!{[}],*}", "!\\"];
const searchHolder = { dir: "" };
if (rgAvailable) {
  check("the search probe fixture is built", () => {
    searchHolder.dir = tree("search", [...SEARCH_FILES, "apps/web/.env.example"]);
  });
  for (const glob of SEARCH_GLOBS) {
    check(`a search with the glob ${JSON.stringify(glob)} lists no protected stand-in`, () => {
      const args = [
        "--no-config",
        "--no-ignore-global",
        "--files",
        "--null",
        "--hidden",
        ...(glob ? ["--glob", glob] : []),
      ];
      const listed = spawnSync("rg", args, { cwd: searchHolder.dir, encoding: "utf8" }).stdout.split("\0");
      assert.deepEqual(
        SEARCH_FILES.filter((item) => listed.includes(item)),
        []
      );
      if (!glob) {
        assert.ok(listed.includes("docs/note.md"));
      }
    });
  }
}

await Promise.all(pending);
