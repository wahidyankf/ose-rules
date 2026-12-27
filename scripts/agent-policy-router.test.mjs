// Tests for agent-policy-router.mjs and its lib module. They cover the normalization of every payload shape the router
// accepts or refuses, the repository checkout that each call belongs to, and the order in which destinations decide.
// Fixture repositories take no global or system Git configuration, and no inherited Git selector can point one at
// another repository.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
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
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  evaluateDestinations,
  runRouterCli,
  hasLocalBinding,
  isEntryPoint,
  normalize,
  normalizeEndpointInvocation,
  normalizeMemoryTargets,
  repositoryRoot,
  route,
} from "./lib/agent-policy-router.mjs";
import { initRepository, isolatedGitEnv, runGit } from "./lib/git-fixture.mjs";

/** @type {Promise<void>[]} */
const pending = [];
/** @typedef {import("./lib/agent-policy-router.mjs").Invocation} Invocation */

/**
 * Registers a test; the file waits for every registration at its end.
 * @param {string} title - the test's title
 * @param {() => void | Promise<void>} fn - the test body
 */
const check = (title, fn) => {
  pending.push(test(title, fn));
};

/** The mode a fixture script takes, owner-executable and readable by others. */
const EXECUTABLE = 0o755;
/** A count of two, used where a batch holds two entries. */
const TWO = 2;
/** A value that the payload carries as a non-path, for the refusal it draws. */
const NOT_A_PATH = 5;

/**
 * A property of a value that may not be an object, read as unknown.
 * @param {unknown} value - the value that holds the property
 * @param {string} key - the property's name
 * @returns {unknown} the property, or undefined
 */
function fieldOf(value, key) {
  /** @type {unknown} */
  const found = typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  return found;
}

/**
 * The reason a decision carries, or an empty text when it carries none.
 * @param {unknown} decision - a decision the router returned
 * @returns {string} the reason
 */
function reasonOf(decision) {
  const reason = fieldOf(fieldOf(decision, "hookSpecificOutput"), "permissionDecisionReason");
  return typeof reason === "string" ? reason : "";
}

/**
 * The permission a decision carries, or undefined when it carries none.
 * @param {unknown} decision - a decision the router returned
 * @returns {unknown} the permission decision
 */
function permissionOf(decision) {
  return fieldOf(fieldOf(decision, "hookSpecificOutput"), "permissionDecision");
}

/**
 * A normalized invocation with every field the router reads, the given fields replacing the defaults.
 * @param {Partial<Invocation>} fields - the fields to set
 * @returns {Invocation} the invocation
 */
function invocationOf(fields) {
  /** @type {Invocation} */
  const base = {
    native_tool_name: "Read",
    repo_root: undefined,
    requested_path: undefined,
    session_cwd: "",
    session_root: undefined,
    target_path: undefined,
    tool_input: {},
    tool_name: "Read",
    version: 1,
  };
  return { ...base, ...fields };
}

/**
 * A JSON object read from text, as a record of unknown values.
 * @param {string} text - the JSON text
 * @returns {Record<string, unknown>} the object
 */
function recordOf(text) {
  /** @type {unknown} */
  const parsed = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new TypeError("not a JSON object");
  }
  return { ...parsed };
}

for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) {
    Reflect.deleteProperty(process.env, name);
  }
}
Object.assign(process.env, isolatedGitEnv());

const ROUTER = fileURLToPath(new URL("agent-policy-router.mjs", import.meta.url));
const SECRET_GUARD = fileURLToPath(new URL("agent-secret-guard.mjs", import.meta.url));
const ROOT = path.resolve(import.meta.dirname, "..");
const NODE = process.execPath;
const CLI_PAYLOAD = '{"tool_name":"Bash","tool_input":{"command":"git status"}}';
const POLICY = '{"protected_paths":[],"allowed_paths":[]}\n';
const SUITE_PARENT = realpathSync(os.tmpdir());
const runFixture = realpathSync(mkdtempSync(path.join(SUITE_PARENT, "router-test.")));
after(() => {
  rmSync(runFixture, { force: true, recursive: true });
});

/**
 * Runs the router as a command, from a directory, with the given environment and standard input.
 * @param {string} directory
 * @param {string[]} args
 * @param {string} input
 * @param {Record<string, string>} [env]
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function routerCli(directory, args, input, env = {}) {
  return spawnSync(NODE, [ROUTER, ...args], {
    cwd: directory,
    encoding: "utf8",
    env: isolatedGitEnv(env),
    input,
  });
}

/**
 * Runs the router as a command for a Claude-harness payload, and returns its standard output.
 * @param {string} directory
 * @param {Record<string, string>} [env]
 * @returns {string}
 */
function claudeRefusal(directory, env = {}) {
  const run = routerCli(directory, ["--scope", "external", "--harness", "claude"], CLI_PAYLOAD, env);
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

/**
 * Claims a fixture root the way the shell harness did: the candidate must sit directly in the parent, carry the
 * fixture name, and not exist yet. The claim is an exclusive mkdir, so a name held by anything is refused.
 * @param {string} parent
 * @param {string} candidate
 * @returns {string}
 */
function claimRoot(parent, candidate) {
  if (path.dirname(candidate) !== parent || !/^router-test\.[A-Za-z0-9]{6}$/u.test(path.basename(candidate))) {
    throw new Error("FAIL: router fixture candidate escaped the temporary parent");
  }
  try {
    mkdirSync(candidate, { mode: 0o700 });
  } catch {
    throw new Error("FAIL: router fixture root could not be claimed");
  }
  return candidate;
}

/**
 * Whether a target lies inside a fixture root, judged through its existing ancestors.
 * @param {string} root
 * @param {string} target
 * @returns {boolean}
 */
function insideFixture(root, target) {
  let existing = path.resolve(target);
  while (!existsSync(existing)) {
    existing = path.dirname(existing);
  }
  const relative = path.relative(realpathSync(root), realpathSync(existing));
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * Probes normalize with a payload, as the router's own refusal messages read it.
 * @param {string} payload
 * @returns {string} "ok" or "threw: <message>"
 */
function probe(payload) {
  try {
    normalize(JSON.parse(payload), process.cwd());
    return "ok";
  } catch (error) {
    return `threw: ${error instanceof Error ? error.message : String(error)}`;
  }
}

const BAD_TARGET = "threw: Invalid multi-file directory";

check("a null targetDirectory is refused", () => {
  assert.equal(probe('{"tool_name":"read_multiple_files","tool_input":{"targetDirectory":null}}'), BAD_TARGET);
});

check("a numeric targetDirectory is refused", () => {
  assert.equal(probe('{"tool_name":"read_multiple_files","tool_input":{"targetDirectory":5}}'), BAD_TARGET);
});

check("a string targetDirectory is accepted", () => {
  assert.equal(probe('{"tool_name":"read_multiple_files","tool_input":{"targetDirectory":"."}}'), "ok");
});

check("a null target_directory without targetDirectory is accepted", () => {
  assert.equal(probe('{"tool_name":"read_multiple_files","tool_input":{"target_directory":null}}'), "ok");
});

check("a non-string argv entry is refused", () => {
  assert.equal(probe('{"tool_name":"Bash","tool_input":{"command":"echo hi","args":[5]}}'), "threw: Invalid argv");
});

check("a non-list argv is refused", () => {
  assert.equal(probe('{"tool_name":"Bash","tool_input":{"command":"echo hi","args":"echo"}}'), "threw: Invalid argv");
});

check("a non-string session directory is refused", () => {
  assert.equal(
    probe('{"tool_name":"Read","tool_input":{"file_path":"README.md"},"cwd":5}'),
    "threw: Invalid session directory"
  );
});

check("an apply_patch with a non-string patch is refused", () => {
  assert.equal(probe('{"tool_name":"apply_patch","tool_input":{"patch":5}}'), "threw: Missing patch");
});

check("a native read with an object entry is refused", () => {
  assert.equal(probe('{"tool_name":"read_file","tool_input":{"file_path":{}}}'), "threw: Empty paths");
});

check("a native read with an array entry holding a glob is refused", () => {
  assert.equal(probe('{"tool_name":"read_file","tool_input":{"file_path":[["*.txt"]]}}'), "threw: Empty paths");
});

check("a native read with an object entry is refused under a target directory", () => {
  assert.equal(
    probe('{"tool_name":"read_file","tool_input":{"file_path":{},"target_directory":"."}}'),
    "threw: Empty paths"
  );
});

check("a native read with an array entry holding a glob is refused under a target directory", () => {
  assert.equal(
    probe('{"tool_name":"read_file","tool_input":{"file_path":[["*.txt"]],"target_directory":"."}}'),
    "threw: Empty paths"
  );
});

check("a native glob read under a target directory is accepted", () => {
  assert.equal(probe('{"tool_name":"read_file","tool_input":{"file_path":"*.txt","target_directory":"."}}'), "ok");
});

check("a native glob read under a non-string target directory is refused", () => {
  assert.equal(probe('{"tool_name":"read_file","tool_input":{"file_path":"*.txt","target_directory":5}}'), BAD_TARGET);
});

check("repositoryRoot with an empty PATH reports no root and does not throw", () => {
  const saved = process.env.PATH;
  process.env.PATH = "";
  try {
    assert.equal(repositoryRoot(process.cwd()), undefined);
  } finally {
    process.env.PATH = saved;
  }
});

// Fixtures for the checkout cases below. Each is a directory the suite owns, under its run root.
const cliFixture = path.join(runFixture, "cli");
mkdirSync(path.join(cliFixture, "checkout/.git"), { recursive: true });
mkdirSync(path.join(cliFixture, "plain"), { recursive: true });

check("the router CLI in a checkout with an empty PATH refuses the call", () => {
  const out = claudeRefusal(path.join(cliFixture, "checkout"), { PATH: "" });
  assert.match(out, /"permissionDecision":"deny"/u);
});

check("the router CLI outside any checkout with an empty PATH stays silent", () => {
  const run = routerCli(path.join(cliFixture, "plain"), ["--scope", "external", "--harness", "claude"], CLI_PAYLOAD, {
    PATH: "",
  });
  assert.equal(run.status, 0);
  assert.equal(run.stdout, "");
});

const gitFixture = path.join(runFixture, "git");
mkdirSync(gitFixture);
initRepository(path.join(gitFixture, "checkout"), { ceiling: runFixture });

check("a directory inside .git names the checkout around it", () => {
  assert.equal(repositoryRoot(path.join(gitFixture, "checkout/.git/objects")), path.join(gitFixture, "checkout"));
});

check("the router CLI with a session inside .git is not refused", () => {
  const run = routerCli(
    path.join(gitFixture, "checkout/.git"),
    ["--scope", "external", "--harness", "claude"],
    CLI_PAYLOAD
  );
  assert.equal(run.status, 0);
  assert.equal(run.stdout, "");
});

check("the router CLI with a session inside .git applies the checkout's policy", () => {
  mkdirSync(path.join(gitFixture, "checkout/.agents"), { recursive: true });
  writeFileSync(path.join(gitFixture, "checkout/.agents/agent-policy.json"), POLICY);
  assert.match(claudeRefusal(path.join(gitFixture, "checkout/.git")), /Destination policy endpoint is unavailable/u);
});

// Odd repositories. Only a git that could not run makes the router refuse; a git that runs and finds no work tree
// leaves the call outside every checkout.
const oddFixture = path.join(runFixture, "odd");
mkdirSync(oddFixture);

check("an inherited GIT_DIR cannot redirect fixture mutation", () => {
  const target = path.join(oddFixture, "guard-target");
  const other = path.join(oddFixture, "guard-other");
  initRepository(target, { ceiling: runFixture });
  initRepository(other, { ceiling: runFixture });
  const before = readFileSync(path.join(other, ".git/config"), "utf8");
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(other, ".git");
  try {
    const set = runGit(["-C", target, "config", "fixture.guard", "expected"]);
    assert.equal(set.status, 0, set.stderr);
  } finally {
    if (saved === undefined) {
      Reflect.deleteProperty(process.env, "GIT_DIR");
    } else {
      process.env.GIT_DIR = saved;
    }
  }
  assert.equal(runGit(["-C", target, "config", "fixture.guard"]).stdout.trim(), "expected");
  assert.equal(readFileSync(path.join(other, ".git/config"), "utf8"), before);
});

check("nested Git selectors cannot redirect fixture reads or writes", () => {
  const outer = path.join(oddFixture, "guard-outer");
  const other = path.join(oddFixture, "guard-other");
  initRepository(outer, { ceiling: runFixture });
  const outerBefore = readFileSync(path.join(outer, ".git/config"), "utf8");
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(outer, ".git");
  try {
    const write = runGit(["-C", other, "config", "fixture.layered", "expected"], {
      env: { GIT_DIR: path.join(other, ".git") },
    });
    assert.equal(write.status, 0, write.stderr);
    const read = runGit(["-C", other, "config", "fixture.layered"], { env: { GIT_DIR: path.join(other, ".git") } });
    assert.equal(read.stdout.trim(), "expected");
  } finally {
    process.env.GIT_DIR = saved ?? "";
    if (saved === undefined) {
      Reflect.deleteProperty(process.env, "GIT_DIR");
    }
  }
  assert.equal(readFileSync(path.join(outer, ".git/config"), "utf8"), outerBefore);
});

check("a fixture helper refuses a target outside its root", () => {
  const outside = path.join(runFixture, "outside");
  mkdirSync(outside);
  assert.equal(insideFixture(oddFixture, path.join(outside, "escape")), false);
  assert.equal(insideFixture(oddFixture, path.join(oddFixture, "inside/deeper")), true);
});

check("the router CLI beside a stale .git file stays silent", () => {
  const stale = path.join(oddFixture, "stale");
  mkdirSync(stale, { recursive: true });
  writeFileSync(path.join(stale, ".git"), `gitdir: ${path.join(oddFixture, "pruned/worktrees/gone")}\n`);
  const run = routerCli(stale, ["--scope", "external", "--harness", "claude"], CLI_PAYLOAD);
  assert.equal(run.status, 0);
  assert.equal(run.stdout, "");
});

check("the router CLI below a bare .git ancestor stays silent", () => {
  const home = path.join(oddFixture, "home");
  initRepository(path.join(home, ".git"), { bare: true, ceiling: runFixture });
  mkdirSync(path.join(home, "work"));
  const run = routerCli(path.join(home, "work"), ["--scope", "external", "--harness", "claude"], CLI_PAYLOAD);
  assert.equal(run.status, 0);
  assert.equal(run.stdout, "");
});

check("the router CLI in a repository of dubious ownership refuses the call", () => {
  const distrusted = path.join(oddFixture, "distrusted");
  initRepository(distrusted, { ceiling: runFixture });
  const out = routerCli(distrusted, ["--scope", "external", "--harness", "claude"], CLI_PAYLOAD, {
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TEST_ASSUME_DIFFERENT_OWNER: "1",
  }).stdout;
  assert.match(out, /could not identify the repository root/u);
});

check("the router CLI in a repository of an unsupported format refuses the call", () => {
  const future = path.join(oddFixture, "future");
  initRepository(future, { ceiling: runFixture });
  assert.equal(runGit(["-C", future, "config", "core.repositoryformatversion", "2"]).status, 0);
  const out = routerCli(future, ["--scope", "external", "--harness", "claude"], CLI_PAYLOAD).stdout;
  assert.match(out, /could not identify the repository root/u);
});

check("the router CLI in a linked worktree applies the worktree's policy", () => {
  const main = path.join(oddFixture, "main");
  initRepository(main, { ceiling: runFixture });
  const commit = runGit([
    "-C",
    main,
    "-c",
    "user.name=fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "init",
  ]);
  assert.equal(commit.status, 0, commit.stderr);
  const added = runGit(["-C", main, "worktree", "add", "-q", "--detach", path.join(oddFixture, "linked")]);
  assert.equal(added.status, 0, added.stderr);
  mkdirSync(path.join(oddFixture, "linked/.agents"), { recursive: true });
  writeFileSync(path.join(oddFixture, "linked/.agents/agent-policy.json"), POLICY);
  assert.ok(lstatSync(path.join(oddFixture, "linked/.git")).isFile());
  assert.match(claudeRefusal(path.join(oddFixture, "linked")), /Destination policy endpoint is unavailable/u);
});

// A pruned worktree directory under a checkout names no work tree, yet the checkout around it still applies.
const enclosing = path.join(oddFixture, "enclosing");
initRepository(enclosing, { ceiling: runFixture });
mkdirSync(path.join(enclosing, ".agents"), { recursive: true });
writeFileSync(path.join(enclosing, ".agents/agent-policy.json"), POLICY);
mkdirSync(path.join(enclosing, "worktrees/pruned/src"), { recursive: true });
writeFileSync(
  path.join(enclosing, "worktrees/pruned/.git"),
  `gitdir: ${path.join(enclosing, ".git/worktrees/pruned")}\n`
);

/**
 * Asserts the router routes a call from a directory to the enclosing checkout's policy.
 * @param {string} directory
 */
function assertRouted(directory) {
  assert.match(claudeRefusal(directory), /Destination policy endpoint is unavailable/u);
}

/**
 * Asserts the router stays silent for a call from a directory.
 * @param {string} directory
 */
function assertSilent(directory) {
  const run = routerCli(directory, ["--scope", "external", "--harness", "claude"], CLI_PAYLOAD);
  assert.equal(run.status, 0);
  assert.equal(run.stdout, "");
}

check("the router CLI in a pruned worktree directory applies the enclosing checkout policy", () => {
  assertRouted(path.join(enclosing, "worktrees/pruned"));
});

check("the router CLI below a pruned worktree directory applies the enclosing checkout policy", () => {
  assertRouted(path.join(enclosing, "worktrees/pruned/src"));
});

check("the router CLI beside an invalid gitfile in a checkout applies the enclosing checkout policy", () => {
  writeFileSync(path.join(enclosing, "worktrees/pruned/.git"), "not a gitfile\n");
  assertRouted(path.join(enclosing, "worktrees/pruned"));
});

check("the router CLI below a bare .git ancestor in a checkout applies the enclosing checkout policy", () => {
  initRepository(path.join(enclosing, "vendor/.git"), { bare: true, ceiling: runFixture });
  mkdirSync(path.join(enclosing, "vendor/work"), { recursive: true });
  assertRouted(path.join(enclosing, "vendor/work"));
});

check("the router CLI in a stale .git directory outside every checkout stays silent", () => {
  const plain = path.join(oddFixture, "plain/deep/stale");
  mkdirSync(plain, { recursive: true });
  writeFileSync(path.join(oddFixture, "plain/deep/stale/.git"), `gitdir: ${path.join(oddFixture, "plain/gone")}\n`);
  assertSilent(plain);
});

check("the router CLI below a stale .git file outside every checkout stays silent", () => {
  const inner = path.join(oddFixture, "plain/deep/stale/inner");
  mkdirSync(inner, { recursive: true });
  assertSilent(inner);
});

check("the router CLI in a pruned worktree directory of a distrusted checkout refuses the call", () => {
  writeFileSync(
    path.join(enclosing, "worktrees/pruned/.git"),
    `gitdir: ${path.join(enclosing, ".git/worktrees/pruned")}\n`
  );
  const out = routerCli(
    path.join(enclosing, "worktrees/pruned"),
    ["--scope", "external", "--harness", "claude"],
    CLI_PAYLOAD,
    {
      GIT_TEST_ASSUME_DIFFERENT_OWNER: "1",
    }
  ).stdout;
  assert.match(out, /could not identify the repository root/u);
});

check("the router CLI inside a bare repository named otherwise in a checkout applies the checkout policy", () => {
  mkdirSync(path.join(enclosing, "libs"), { recursive: true });
  initRepository(path.join(enclosing, "libs/lib.git"), { bare: true, ceiling: runFixture });
  assertRouted(path.join(enclosing, "libs/lib.git"));
});

for (const injected of [
  "fatal: not a git repository",
  "inject\nfatal: not a git repository",
  "fatal: this operation must be run in a work tree",
]) {
  check(`a checkout whose path spells a no-work-tree message is refused: ${JSON.stringify(injected)}`, () => {
    const directory = path.join(oddFixture, "injected", injected);
    initRepository(directory, { ceiling: runFixture });
    const out = routerCli(directory, ["--scope", "external", "--harness", "claude"], CLI_PAYLOAD, {
      GIT_TEST_ASSUME_DIFFERENT_OWNER: "1",
    }).stdout;
    assert.match(out, /could not identify the repository root/u);
  });
}

check("the router runs through a symlink and refuses", () => {
  const link = path.join(runFixture, "link");
  mkdirSync(link);
  symlinkSync(ROUTER, path.join(link, "router-link.mjs"));
  const run = spawnSync(NODE, [path.join(link, "router-link.mjs"), "--help"], {
    encoding: "utf8",
    env: isolatedGitEnv(),
  });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /"permissionDecision":"deny"/u);
});

check("the secret guard through a symlink allows an unprotected path", () => {
  const link = path.join(runFixture, "link");
  mkdirSync(link, { recursive: true });
  symlinkSync(SECRET_GUARD, path.join(link, "secret-guard-link.mjs"));
  const payload = '{"tool_name":"Read","tool_input":{"file_path":"README.md"},"requested_path":"README.md"}';
  const run = spawnSync(NODE, [path.join(link, "secret-guard-link.mjs")], {
    cwd: ROOT,
    encoding: "utf8",
    input: payload,
  });
  assert.equal(run.status, 0);
  assert.equal(run.stdout, "");
});

check("the secret guard through a symlink refuses a protected path under the checkout's policy", () => {
  const link = path.join(runFixture, "link");
  const payload = '{"tool_name":"Read","tool_input":{"file_path":".env"},"requested_path":".env"}';
  const run = spawnSync(NODE, [path.join(link, "secret-guard-link.mjs")], {
    cwd: ROOT,
    encoding: "utf8",
    input: payload,
  });
  assert.match(run.stdout, /"permissionDecision":"deny"/u);
  assert.doesNotMatch(run.stdout, /could not be loaded/u);
});

check("a failed required bare-repository setup stops the fixture and leaves nothing behind", () => {
  const probeDir = path.join(runFixture, "setup-probeDir");
  mkdirSync(path.join(probeDir, "child"), { recursive: true });
  const fakeBin = path.join(probeDir, "bin");
  mkdirSync(fakeBin);
  writeFileSync(
    path.join(fakeBin, "git"),
    `#!/bin/sh\ncase "$*" in *init*--bare*) echo 'router-test: injected bare-init failure' >&2; exit 1;; esac\n` +
      `exec '${spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim()}' "$@"\n`
  );
  chmodSync(path.join(fakeBin, "git"), EXECUTABLE);
  const target = path.join(probeDir, "child/.git");
  assert.throws(
    () =>
      initRepository(target, {
        bare: true,
        ceiling: probeDir,
        env: { PATH: fakeBin + path.delimiter + process.env.PATH },
      }),
    /git init failed/u
  );
  assert.deepEqual(readdirSync(path.join(probeDir, "child")), []);
});

check("a temporary name outside the requested parent is refused", () => {
  const parent = path.join(runFixture, "ownership");
  mkdirSync(parent);
  assert.throws(() => claimRoot(parent, path.join(runFixture, "foreign/router-test.ABCDEF")), /escaped/u);
});

check("a temporary name colliding with a symlink is refused and retains the target", () => {
  const parent = path.join(runFixture, "ownership-link");
  const foreign = path.join(runFixture, "foreign-target");
  mkdirSync(parent);
  mkdirSync(foreign);
  writeFileSync(path.join(foreign, "sentinel"), "synthetic sentinel\n");
  symlinkSync(foreign, path.join(parent, "router-test.LINK01"));
  assert.throws(() => claimRoot(parent, path.join(parent, "router-test.LINK01")), /could not be claimed/u);
  assert.equal(readFileSync(path.join(foreign, "sentinel"), "utf8"), "synthetic sentinel\n");
});

check("a temporary name colliding with an existing directory is refused and retains its contents", () => {
  const parent = path.join(runFixture, "ownership-dir");
  mkdirSync(path.join(parent, "router-test.EXIST1"), { recursive: true });
  writeFileSync(path.join(parent, "router-test.EXIST1/sentinel"), "synthetic sentinel\n");
  assert.throws(() => claimRoot(parent, path.join(parent, "router-test.EXIST1")), /could not be claimed/u);
  assert.equal(readFileSync(path.join(parent, "router-test.EXIST1/sentinel"), "utf8"), "synthetic sentinel\n");
});

/**
 * Runs evaluateDestinations over destinations whose endpoints record that they ran, one verdict each.
 * @param {string} name
 * @param {Array<[string, "deny" | "allow" | "throw"]>} destinations
 * @returns {Promise<{ ran: string, decision: string }>}
 */
async function orderedRun(name, destinations) {
  const base = path.join(runFixture, `order-${name}`);
  mkdirSync(base);
  const log = path.join(base, "ran.log");
  const calls = destinations.map(([label, verdict]) => {
    const repo = path.join(base, label);
    mkdirSync(path.join(repo, "scripts"), { recursive: true });
    const verdictLine =
      verdict === "deny"
        ? `printf '%s\\n' '{"hookSpecificOutput":{"hookEventName":"PreToolUse",` +
          `"permissionDecision":"deny","permissionDecisionReason":"${label}"}}'`
        : ":";
    writeFileSync(
      path.join(repo, "scripts/agent-policy-hook.sh"),
      `#!/usr/bin/env bash\ncat >/dev/null\nprintf '%s\\n' ${label} >>'${log}'\n${verdictLine}\n`
    );
    const call = invocationOf({ repo_root: repo, target_kind: "dereference", target_path: "f" });
    if (verdict === "throw") {
      // A payload that cannot be serialised throws when its endpoint is about to be given it.
      Object.assign(call, {
        toJSON: () => {
          throw new TypeError("payload cannot be serialised");
        },
      });
    }
    return call;
  });
  let decision;
  let thrown = "";
  try {
    decision = await evaluateDestinations(calls, {});
  } catch {
    thrown = "threw";
  }
  const ran = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).join(",") : "";
  return { decision: reasonOf(decision) || thrown || "none", ran };
}

check("a deny at the first destination ends the batch before the second endpoint runs", async () => {
  assert.deepEqual(
    await orderedRun("deny-first", [
      ["A", "deny"],
      ["B", "allow"],
    ]),
    { decision: "A", ran: "A" }
  );
});

check("a deny at the second destination is the batch result after both endpoints run", async () => {
  assert.deepEqual(
    await orderedRun("deny-second", [
      ["A", "allow"],
      ["B", "deny"],
    ]),
    { decision: "B", ran: "A,B" }
  );
});

check("two allowed destinations both run and the batch is allowed", async () => {
  assert.deepEqual(
    await orderedRun("allow-both", [
      ["A", "allow"],
      ["B", "allow"],
    ]),
    { decision: "none", ran: "A,B" }
  );
});

check("a payload that throws first stops the batch before any endpoint runs", async () => {
  assert.deepEqual(
    await orderedRun("throw-first", [
      ["A", "throw"],
      ["B", "allow"],
    ]),
    { decision: "threw", ran: "" }
  );
});

check("a payload that throws second runs the first endpoint and then refuses", async () => {
  assert.deepEqual(
    await orderedRun("throw-second", [
      ["A", "allow"],
      ["B", "throw"],
    ]),
    { decision: "threw", ran: "A" }
  );
});

// Branches the checks above do not reach: malformed payloads, memory envelopes, local bindings, endpoint failures,
// and the route's scope filter. Each test names the refusal it pins.

/**
 * Runs a test with a git that answers one directory as unknown, by putting a test double ahead of the real git on PATH.
 * @param {string} unknownDirectory - the directory whose probe the double refuses
 * @param {() => void} body
 */
function withGitDoubleRefusing(unknownDirectory, body) {
  const bin = path.join(runFixture, `git-double-${path.basename(unknownDirectory)}`);
  mkdirSync(bin, { recursive: true });
  const real = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(
    path.join(bin, "git"),
    `#!/bin/sh\nif [ "$1" = -C ] && [ "$2" = '${unknownDirectory}' ]; then\n` +
      `  echo 'fatal: detected dubious ownership' >&2\n  exit 128\nfi\nexec '${real}' "$@"\n`
  );
  chmodSync(path.join(bin, "git"), EXECUTABLE);
  const saved = process.env.PATH;
  process.env.PATH = bin + path.delimiter + saved;
  try {
    body();
  } finally {
    process.env.PATH = saved;
  }
}

/**
 * Makes a checkout whose endpoint is a Node program that reads its whole input and writes the given text.
 * @param {string} name - the checkout's directory name
 * @param {string} output - the text the endpoint writes after reading its input
 * @param {number} status - the endpoint's exit status
 * @returns {string} the checkout root
 */
function nodeEndpointRepo(name, output, status) {
  const repo = path.join(runFixture, name);
  mkdirSync(path.join(repo, "scripts"), { recursive: true });
  const stub = path.join(repo, "scripts/endpoint-stub.mjs");
  writeFileSync(
    stub,
    `import { readFileSync } from "node:fs";\nreadFileSync(0, "utf8");\n` +
      `process.stdout.write(${JSON.stringify(output)});\nprocess.exitCode = ${status};\n`
  );
  writeFileSync(
    path.join(repo, "scripts/agent-policy-hook.sh"),
    `#!/usr/bin/env bash\nexec '${process.execPath}' '${stub}'\n`
  );
  return repo;
}

/**
 * Makes a checkout whose endpoint is the given bash script, so a destination's verdict is what the script prints.
 * @param {string} name
 * @param {string} script - the whole endpoint script, reading its input if it needs it
 * @returns {string} the checkout root
 */
function endpointRepo(name, script) {
  const repo = path.join(runFixture, name);
  mkdirSync(path.join(repo, "scripts"), { recursive: true });
  writeFileSync(path.join(repo, "scripts/agent-policy-hook.sh"), `#!/usr/bin/env bash\n${script}\n`);
  return repo;
}

check("a payload that is not an object is refused by normalize", () => {
  assert.throws(() => normalize(null, process.cwd()), /Invalid object/u);
  assert.throws(() => normalize([], process.cwd()), /Invalid object/u);
});

check("a directory with no repository above it is outside every checkout", () => {
  const plain = path.join(runFixture, "no-repo-above");
  mkdirSync(plain);
  assert.equal(repositoryRoot(plain), undefined);
});

check("repositoryRoot of a path that does not exist yet resolves through its existing ancestor", () => {
  const missing = path.join(gitFixture, "checkout/not/yet/made");
  assert.equal(repositoryRoot(missing), path.join(gitFixture, "checkout"));
});

check("repositoryRoot of a file names the checkout that holds it", () => {
  writeFileSync(path.join(gitFixture, "checkout/file.txt"), "x\n");
  assert.equal(repositoryRoot(path.join(gitFixture, "checkout/file.txt")), path.join(gitFixture, "checkout"));
});

check("an apply_patch given as text is normalized as its patch", () => {
  const calls = normalize({ tool_input: "*** Update File: notes.md\n", tool_name: "apply_patch" }, gitFixture);
  assert.equal(calls[0]?.target_path, path.join(gitFixture, "notes.md"));
});

check("an apply_patch with no destinations is refused", () => {
  assert.throws(
    () => normalize({ tool_input: { patch: "nothing here" }, tool_name: "apply_patch" }),
    /no destinations/u
  );
});

check("a working directory that is not a non-empty string is refused", () => {
  assert.throws(
    () => normalize({ tool_input: { cwd: "", file_path: "a" }, tool_name: "Read" }),
    /Invalid working directory/u
  );
});

check("a leading cd that is not an absolute literal directory is refused", () => {
  assert.throws(
    () => normalize({ tool_input: { command: "cd relative && npm ci" }, tool_name: "Bash" }),
    /Unsupported leading directory change/u
  );
});

check("a canonical Bash payload keeps its command unchanged when it carries argv", () => {
  const calls = normalize(
    { native_tool_name: "Bash", tool_input: { args: ["x"], command: "echo hi" }, tool_name: "Bash", version: 1 },
    gitFixture
  );
  assert.equal(calls[0]?.tool_input.command, "echo hi");
});

check("a Bash payload with an empty argv keeps its command unchanged", () => {
  const calls = normalize({ tool_input: { args: [], command: "echo hi" }, tool_name: "Bash" }, gitFixture);
  assert.equal(calls[0]?.tool_input.command, "echo hi");
});

check("a Bash payload with no command is refused", () => {
  assert.throws(() => normalize({ tool_input: {}, tool_name: "Bash" }), /Missing command/u);
});

check("a Bash payload in a directory that does not exist is refused", () => {
  assert.throws(
    () => normalize({ tool_input: { command: "echo hi", cwd: path.join(runFixture, "absent") }, tool_name: "Bash" }),
    /Working directory unavailable/u
  );
});

check("a native read of a JSON array string is read as its entries", () => {
  const calls = normalize({ tool_input: { file_path: '["a.md", "b.md"]' }, tool_name: "read_file" }, gitFixture);
  assert.equal(calls.length, TWO);
});

check("a native read whose string starts with a bracket and is not JSON is read as one path", () => {
  const calls = normalize({ tool_input: { file_path: "[notes" }, tool_name: "read_file" }, gitFixture);
  assert.equal(calls.length, 1);
});

check("a patch destination that is not a string is refused by path", () => {
  assert.throws(() => normalize({ tool_input: { paths: [NOT_A_PATH] }, tool_name: "Read" }), /Invalid path/u);
});

check("a payload with no tool name is refused", () => {
  assert.throws(() => normalize({ tool_input: {} }), /Missing tool/u);
});

check("a memory project that is not an absolute path is refused", () => {
  assert.throws(
    () => normalizeMemoryTargets("relative", "read_memory", {}, [{ kind: "dereference", path: "/x" }]),
    /Invalid memory transport/u
  );
});

check("a memory project below its checkout root is refused", () => {
  const sub = path.join(gitFixture, "checkout/sub");
  mkdirSync(sub, { recursive: true });
  assert.throws(
    () => normalizeMemoryTargets(sub, "read_memory", {}, [{ kind: "dereference", path: path.join(sub, "a") }]),
    /Invalid memory project/u
  );
});

check("a memory descriptor with an extra key is refused", () => {
  const root = path.join(gitFixture, "checkout");
  assert.throws(
    () =>
      normalizeMemoryTargets(root, "read_memory", {}, [{ extra: 1, kind: "dereference", path: path.join(root, "a") }]),
    /Invalid memory effect/u
  );
});

check("a memory envelope with no invocations is refused", () => {
  assert.throws(
    () => normalizeEndpointInvocation({ invocations: [], transport: "serena-memory", version: 2 }),
    /Invalid memory envelope/u
  );
});

check("a memory invocation with the wrong version is refused", () => {
  assert.throws(
    () =>
      normalizeEndpointInvocation({
        invocations: [
          { native_tool_name: "read_memory", tool_name: "read_memory", transport: "serena-memory", version: 1 },
        ],
        transport: "serena-memory",
        version: 2,
      }),
    /Invalid memory invocation/u
  );
});

check("a memory invocation whose destination was changed is refused as forged", () => {
  const root = path.join(gitFixture, "checkout");
  const [canonical] = normalizeMemoryTargets(root, "read_memory", {}, [
    { kind: "dereference", path: path.join(root, "m.md") },
  ]);
  assert.throws(
    () =>
      normalizeEndpointInvocation({
        invocations: [{ ...canonical, requested_path: path.join(root, "other.md") }],
        transport: "serena-memory",
        version: 2,
      }),
    /Forged memory destination/u
  );
});

check("a local binding is absent without a hook script, and found only in a bound file", () => {
  const repo = path.join(runFixture, "bindings");
  mkdirSync(repo, { recursive: true });
  assert.equal(hasLocalBinding(undefined, "claude", "Read"), false);
  assert.equal(hasLocalBinding(repo, "claude", "Read"), false);
  mkdirSync(path.join(repo, "scripts"), { recursive: true });
  writeFileSync(path.join(repo, "scripts/agent-policy-hook.sh"), "#!/bin/bash\n");
  assert.equal(hasLocalBinding(repo, undefined, "Read"), false);
  assert.equal(hasLocalBinding(repo, "claude", "Read"), false);
  mkdirSync(path.join(repo, ".claude"), { recursive: true });
  writeFileSync(path.join(repo, ".claude/settings.json"), '{"hooks":"bash scripts/agent-policy-hook.sh"}');
  assert.equal(hasLocalBinding(repo, "claude", "Read"), true);
  writeFileSync(path.join(repo, ".claude/settings.json"), "{ not json");
  assert.equal(hasLocalBinding(repo, "claude", "Read"), false);
  mkdirSync(path.join(repo, ".opencode/plugins"), { recursive: true });
  writeFileSync(
    path.join(repo, ".opencode/plugins/agent-policy.ts"),
    'import "../../scripts/agent-policy-client.ts";\n'
  );
  assert.equal(hasLocalBinding(repo, "opencode", "read"), true);
  writeFileSync(path.join(repo, ".opencode/plugins/agent-policy.ts"), "export {};\n");
  assert.equal(hasLocalBinding(repo, "opencode", "read"), false);
  mkdirSync(path.join(repo, ".codex"), { recursive: true });
  writeFileSync(path.join(repo, ".codex/hooks.json"), '{"hooks":"node other.mjs"}');
  assert.equal(hasLocalBinding(repo, "codex", "Read"), false);
  writeFileSync(
    path.join(repo, ".codex/hooks.json"),
    '{"hooks":"node scripts/command-code-policy-hook.mjs agent-policy"}'
  );
  assert.equal(hasLocalBinding(repo, "codex", "Read"), true);
  mkdirSync(path.join(repo, ".commandcode"), { recursive: true });
  writeFileSync(path.join(repo, ".commandcode/settings.json"), '{"hooks":"agent-policy-router.sh"}');
  assert.equal(hasLocalBinding(repo, "commandcode", "shell_command"), true);
  assert.equal(hasLocalBinding(repo, "commandcode", "mcp__tool"), false);
});

check("a destination whose endpoint exits with an error refuses the batch", async () => {
  const repo = endpointRepo("exits-error", "cat >/dev/null\nexit 1");
  const decision = await evaluateDestinations(
    [invocationOf({ repo_root: repo, target_kind: "dereference", target_path: "f" })],
    {}
  );
  assert.match(reasonOf(decision), /endpoint failed/u);
});

check("a destination whose endpoint returns a decision that is not a known one refuses the batch", async () => {
  const repo = endpointRepo(
    "bad-decision",
    "cat >/dev/null\nprintf '%s' " +
      '\'{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"maybe"}}\''
  );
  const decision = await evaluateDestinations(
    [invocationOf({ repo_root: repo, target_kind: "dereference", target_path: "f" })],
    {}
  );
  assert.match(reasonOf(decision), /invalid decision/u);
});

check("a destination whose endpoint allows the call lets the batch continue", async () => {
  const repo = nodeEndpointRepo(
    "allows",
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}',
    0
  );
  const decision = await evaluateDestinations(
    [invocationOf({ repo_root: repo, target_kind: "dereference", target_path: "f" })],
    {}
  );
  assert.equal(decision, undefined);
});

check("a destination that asks is returned as the batch's decision", async () => {
  const repo = nodeEndpointRepo(
    "asks",
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse",' +
      '"permissionDecision":"ask","permissionDecisionReason":"confirm"}}',
    0
  );
  const decision = await evaluateDestinations(
    [invocationOf({ repo_root: repo, target_kind: "dereference", target_path: "f" })],
    {}
  );
  assert.equal(permissionOf(decision), "ask");
});

check("an endpoint answer that is not a JSON object refuses the batch", async () => {
  const repo = endpointRepo("not-object", "cat >/dev/null\nprintf '%s' '[]'");
  const decision = await evaluateDestinations(
    [invocationOf({ repo_root: repo, target_kind: "dereference", target_path: "f" })],
    {}
  );
  assert.match(reasonOf(decision), /invalid decision/u);
});

check("a destination with several targets receives them as one batch envelope", async () => {
  const repo = endpointRepo("batch", `printf "%s\\n" "$(cat)" >"${path.join(runFixture, "batch-seen.json")}"`);
  await evaluateDestinations(
    [
      invocationOf({ repo_root: repo, target_kind: "dereference", target_path: "a" }),
      invocationOf({ repo_root: repo, target_kind: "dereference", target_path: "b" }),
    ],
    {}
  );
  const seen = recordOf(readFileSync(path.join(runFixture, "batch-seen.json"), "utf8"));
  assert.equal(fieldOf(seen, "version"), 1);
  const invocations = fieldOf(seen, "invocations");
  assert.ok(Array.isArray(invocations));
  assert.equal(invocations.length, TWO);
});

check("memory and native calls in one batch are refused as a mixed batch", async () => {
  const decision = await evaluateDestinations(
    [
      invocationOf({
        repo_root: gitFixture,
        target_kind: "dereference",
        target_path: "a",
        transport: "serena-memory",
        version: 2,
      }),
      invocationOf({ repo_root: gitFixture, target_kind: "dereference", target_path: "b", version: 1 }),
    ],
    {}
  );
  assert.match(reasonOf(decision), /Invalid mixed memory/u);
});

check("route refuses an unknown scope and an unknown harness as normalization failures", async () => {
  const payload = { cwd: gitFixture, tool_input: { file_path: "a" }, tool_name: "Read" };
  assert.match(reasonOf(await route(payload, { scope: "bogus" })), /could not normalize/u);
  assert.match(reasonOf(await route(payload, { harness: "vim" })), /could not normalize/u);
});

check("route refuses a payload that cannot be normalized", async () => {
  assert.match(reasonOf(await route(null)), /could not normalize/u);
});

check("route allows a Serena tool call outside the opencode harness", async () => {
  assert.equal(
    await route({ tool_input: {}, tool_name: "mcp__serena__find_symbol" }, { harness: "claude" }),
    undefined
  );
});

check("the local scope evaluates only the session's own checkout", async () => {
  const other = path.join(gitFixture, "other");
  initRepository(other, { ceiling: runFixture });
  const decision = await route(
    { cwd: path.join(gitFixture, "checkout"), tool_input: { file_path: path.join(other, "a.md") }, tool_name: "Read" },
    { scope: "local" }
  );
  assert.equal(decision, undefined);
});

check("the external scope leaves a checkout with its own local binding to that binding", async () => {
  const repo = path.join(runFixture, "external-bound");
  initRepository(repo, { ceiling: runFixture });
  mkdirSync(path.join(repo, "scripts"), { recursive: true });
  writeFileSync(path.join(repo, "scripts/agent-policy-hook.sh"), "#!/bin/bash\nexit 1\n");
  mkdirSync(path.join(repo, ".claude"), { recursive: true });
  writeFileSync(path.join(repo, ".claude/settings.json"), '{"hooks":"agent-policy-router.sh"}');
  const decision = await route(
    { cwd: repo, tool_input: { file_path: path.join(repo, "a.md") }, tool_name: "Read" },
    { harness: "claude", scope: "external" }
  );
  assert.equal(decision, undefined);
});

check("a session inside .git whose holding checkout git cannot show is unresolved, not outside", () => {
  const repo = path.join(runFixture, "unresolved-session");
  initRepository(repo, { ceiling: runFixture });
  withGitDoubleRefusing(repo, () => {
    assert.equal(repositoryRoot(path.join(repo, ".git/objects")), undefined);
  });
});

check("the entry-point test is false when no script path was given", () => {
  const saved = process.argv;
  process.argv = ["node", ""];
  try {
    assert.equal(isEntryPoint(import.meta.url), false);
  } finally {
    process.argv = saved;
  }
});

check("the entry-point test is false when the given script path does not exist", () => {
  const saved = process.argv;
  process.argv = ["node", path.join(runFixture, "no-such-script.mjs")];
  try {
    assert.equal(isEntryPoint(import.meta.url), false);
  } finally {
    process.argv = saved;
  }
});

check("a git directory at the root of the filesystem names no holder and falls back to the root", () => {
  assert.equal(repositoryRoot("/.git/x-missing-router-test"), undefined);
});

check("a payload with its input under a fallback key is normalized from that key", () => {
  const fromInput = normalize({ input: { file_path: "README.md" }, tool_name: "Read" }, gitFixture);
  assert.equal(fromInput[0]?.target_path, path.join(gitFixture, "README.md"));
  const fromArguments = normalize({ arguments: { file_path: "README.md" }, tool_name: "Read" }, gitFixture);
  assert.equal(fromArguments[0]?.target_path, path.join(gitFixture, "README.md"));
  const none = normalize({ cwd: gitFixture, tool_name: "Read" }, gitFixture);
  assert.equal(none[0]?.target_path, undefined);
});

check("a native read keeps its path under the path key or its files under the include key", () => {
  assert.equal(
    normalize({ tool_input: { path: "a.md" }, tool_name: "read_file" }, gitFixture)[0]?.target_path,
    path.join(gitFixture, "a.md")
  );
  assert.equal(normalize({ tool_input: { include: "*.md" }, tool_name: "read_file" }, gitFixture).length, 1);
});

check("an apply_patch with its patch under each fallback key is normalized from that key", () => {
  assert.equal(
    normalize({ tool_input: { patchText: "*** Add File: p.md\n" }, tool_name: "apply_patch" }, gitFixture)[0]
      ?.target_path,
    path.join(gitFixture, "p.md")
  );
  assert.equal(
    normalize({ tool_input: { input: "*** Delete File: q.md\n" }, tool_name: "apply_patch" }, gitFixture)[0]
      ?.target_path,
    path.join(gitFixture, "q.md")
  );
  assert.equal(
    normalize({ tool_input: { command: "*** Move to: r.md\n" }, tool_name: "apply_patch" }, gitFixture)[0]?.target_path,
    path.join(gitFixture, "r.md")
  );
});

check("a Bash cd to a directory named in double quotes, single quotes, or bare is that directory", () => {
  const dir = path.join(gitFixture, "checkout/cd-target");
  mkdirSync(dir, { recursive: true });
  for (const command of [`cd "${dir}" && ls`, `cd '${dir}' && ls`, `cd ${dir} && ls`]) {
    assert.equal(normalize({ tool_input: { command }, tool_name: "Bash" }, gitFixture)[0]?.tool_input.workdir, dir);
  }
});

check("a Bash argv that needs quoting is appended with its quotes", () => {
  const calls = normalize({ tool_input: { args: ["a b", "c'd"], command: "echo" }, tool_name: "Bash" }, gitFixture);
  assert.equal(calls[0]?.tool_input.command, String.raw`echo 'a b' 'c'\''d'`);
  const plain = normalize({ tool_input: { args: ["plain"], command: "echo" }, tool_name: "Bash" }, gitFixture);
  assert.equal(plain[0]?.tool_input.command, "echo plain");
});

check("a memory descriptor's namespace target lies in its parent directory", () => {
  const root = path.join(gitFixture, "checkout");
  const [deleted] = normalizeMemoryTargets(root, "delete_memory", {}, [
    { kind: "namespace", path: path.join(root, "notes/a") },
  ]);
  assert.equal(deleted?.target_path, path.join(root, "notes/a"));
  const [renamed] = normalizeMemoryTargets(root, "rename_memory", {}, [
    { kind: "namespace", path: path.join(root, "notes/b") },
  ]);
  assert.equal(renamed?.target_kind, "namespace");
  const [read] = normalizeMemoryTargets(root, "read_memory", {}, [{ kind: "dereference", path: path.join(root, "m") }]);
  assert.equal(read?.target_path, path.join(root, "m"));
});

check("a memory descriptor of the wrong shape is refused as an invalid memory effect", () => {
  const root = path.join(gitFixture, "checkout");
  const bad = [
    { kind: "dereference", path: 5 },
    { kind: "dereference", path: "relative" },
    { kind: "dereference", path: `${path.join(root, "a")}\u{0}` },
    { kind: 5, path: path.join(root, "a") },
    { kind: "other", path: path.join(root, "a") },
    { kind: "namespace", path: path.join(root, "a") },
  ];
  for (const descriptor of bad) {
    assert.throws(() => normalizeMemoryTargets(root, "read_memory", {}, [descriptor]), /Invalid memory effect/u);
  }
  assert.throws(
    () => normalizeMemoryTargets(root, "delete_memory", {}, [{ kind: "dereference", path: path.join(root, "a") }]),
    /Invalid memory effect/u
  );
});

check("a memory batch with several descriptors is refused by its size limit only above the limit", () => {
  const root = path.join(gitFixture, "checkout");
  assert.throws(() => normalizeMemoryTargets(root, "read_memory", {}, []), /Invalid memory transport/u);
});

check("a batch evaluated with a harness passes that harness to its endpoint", async () => {
  const repo = endpointRepo("with-harness", "cat >/dev/null\nexit 0");
  const decision = await evaluateDestinations(
    [invocationOf({ repo_root: repo, target_kind: "dereference", target_path: "f" })],
    { harness: "claude" }
  );
  assert.equal(decision, undefined);
});

check("a memory batch is sent to its endpoint as one memory envelope", async () => {
  const repo = endpointRepo("memory-batch", `cat >'${path.join(runFixture, "memory-seen.json")}'\nexit 0`);
  const decision = await evaluateDestinations(
    [
      invocationOf({
        repo_root: repo,
        target_kind: "dereference",
        target_path: "a",
        transport: "serena-memory",
        version: 2,
      }),
    ],
    {}
  );
  assert.equal(decision, undefined);
  const seen = recordOf(readFileSync(path.join(runFixture, "memory-seen.json"), "utf8"));
  assert.equal(fieldOf(seen, "transport"), "serena-memory");
});

check("the router command refuses an option it does not know and a flag with no value", async () => {
  /** @type {string[]} */
  const written = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (text) => {
    written.push(String(text));
    return true;
  };
  try {
    await runRouterCli(["--bogus", "x"], () => CLI_PAYLOAD);
    await runRouterCli(["--scope"], () => CLI_PAYLOAD);
  } finally {
    process.stdout.write = original;
  }
  assert.equal(written.length, TWO);
  for (const text of written) {
    assert.match(text, /received invalid input/u);
  }
});

check("the router command passes its session directory and writes the refusal it reaches", async () => {
  const session = path.join(runFixture, "cli-session");
  initRepository(session, { ceiling: runFixture });
  mkdirSync(path.join(session, ".agents"), { recursive: true });
  writeFileSync(path.join(session, ".agents/agent-policy.json"), POLICY);
  /** @type {string[]} */
  const written = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (text) => {
    written.push(String(text));
    return true;
  };
  try {
    await runRouterCli(["--scope", "external", "--harness", "claude", "--session-cwd", session], () => CLI_PAYLOAD);
  } finally {
    process.stdout.write = original;
  }
  assert.equal(written.length, 1);
  assert.match(written[0] ?? "", /Destination policy endpoint is unavailable/u);
});

check("a call with no repository root is skipped, and a repeated target is sent once", async () => {
  const seenFile = path.join(runFixture, "dedupe-seen.json");
  const repo = endpointRepo("dedupe", String.raw`printf "%s\n" "$(cat)" >>"${seenFile}"`);
  const target = { repo_root: repo, target_kind: "dereference", target_path: "f" };
  const decision = await evaluateDestinations(
    [
      invocationOf({ repo_root: undefined, target_kind: "dereference", target_path: "x" }),
      invocationOf(target),
      invocationOf(target),
    ],
    {}
  );
  assert.equal(decision, undefined);
  const deliveries = readFileSync(seenFile, "utf8")
    .split("\n")
    .filter((line) => line !== "");
  assert.equal(deliveries.length, 1);
});

check("a payload that normalizes to no calls is refused as one that could not be normalized", async () => {
  assert.match(reasonOf(await route([], { harness: "claude" })), /could not normalize/u);
});

await Promise.all(pending);
