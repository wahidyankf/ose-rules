import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
const work = realpathSync(mkdtempSync(path.join(os.tmpdir(), "git-fixture-isolation-")));
const RUN_NODE = "scripts/run-node.sh";
const ENTRY = "scripts/command-code-policy-hook.mjs";
const SELECTOR_TEST = "scripts/command-code-selector.test.mjs";
const PROBE = "scripts/command-code-isolation-probe.mjs";
const ASSETS = [
  ".commandcode/settings.json",
  RUN_NODE,
  ENTRY,
  "scripts/lib/command-code-policy-hook.mjs",
  "scripts/lib/process.mjs",
  SELECTOR_TEST,
  "scripts/agent-policy-router.sh",
  "scripts/agent-policy-router.mjs",
  "scripts/agent-policy-endpoint.mjs",
  "scripts/agent-secret-guard.mjs",
];
const WATCHED = ["config", "index", "HEAD"];
const NOT_EXECUTABLE = 126;
const PROBE_TIMEOUT_MS = 120_000;
const discoveryEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
const LOCAL_SELECTORS = new Set(
  execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8", env: discoveryEnv })
    .split("\n")
    .filter(Boolean)
);

process.on("exit", () => {
  rmSync(work, { force: true, recursive: true });
});

/**
 * The environment without the local Git selectors, the config overrides, and the template, with the global config off.
 * @returns {NodeJS.ProcessEnv}
 */
function cleanEnvironment() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !LOCAL_SELECTORS.has(name)));
  for (const name of Object.keys(env)) {
    if (name.startsWith("GIT_CONFIG_KEY_") || name.startsWith("GIT_CONFIG_VALUE_")) {
      Reflect.deleteProperty(env, name);
    }
  }
  return {
    ...env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_SYSTEM: "/dev/null",
    PATH: `${path.dirname(process.execPath)}${path.delimiter}${env.PATH ?? ""}`,
  };
}

const clean = cleanEnvironment();
const chooser = path.join(work, "project chooser");
mkdirSync(chooser);
const shim = path.join(chooser, "node");

/**
 * Makes a file executable for its owner and readable by others.
 * @param {string} target
 */
function markExecutable(target) {
  spawnSync("chmod", ["755", target]);
}

writeFileSync(
  shim,
  [
    "#!/bin/bash",
    "set -euo pipefail",
    `[[ $(pwd -P) == '${repo}' ]] || exit 126`,
    `exec '${process.execPath}' "$@"`,
    "",
  ].join("\n")
);
markExecutable(shim);
const contextEnv = { ...clean, PATH: `${chooser}${path.delimiter}${clean.PATH ?? ""}` };

/**
 * SHA-256 of a file's content.
 * @param {string} target
 * @returns {string}
 */
function digest(target) {
  return createHash("sha256").update(readFileSync(target)).digest("hex");
}

/**
 * Copies a repository file into a clone at the same relative path.
 * @param {string} clone
 * @param {string} relative
 */
function copyIntoClone(clone, relative) {
  mkdirSync(path.dirname(path.join(clone, relative)), { recursive: true });
  copyFileSync(path.join(repo, relative), path.join(clone, relative));
}

/** The probe run inside the clone: it purges the inherited selectors, runs the selector regression, then reports. */
const PROBE_BODY = [
  'import { spawnSync } from "node:child_process";',
  'import path from "node:path";',
  "",
  'const root = path.resolve(import.meta.dirname, "..");',
  'const inherited = spawnSync("git", ["rev-parse", "--local-env-vars"], { env: process.env, encoding: "utf8" });',
  String.raw`for (const name of inherited.stdout.split("\n").filter(Boolean)) {`,
  "  delete process.env[name];",
  "}",
  "for (const name of Object.keys(process.env)) {",
  '  if (name.startsWith("GIT_CONFIG_KEY_") || name.startsWith("GIT_CONFIG_VALUE_")) delete process.env[name];',
  "}",
  "delete process.env.GIT_TEMPLATE_DIR;",
  `const selector = spawnSync(process.execPath, ["--test", path.join(root, "${SELECTOR_TEST}")], { cwd: root, encoding: "utf8", env: process.env });`,
  "if (selector.status !== 0) process.exitCode = 1;",
  'const query = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));',
  String.raw`const names = spawnSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8", env: query }).stdout.split("\n").filter(Boolean);`,
  'const purged = !names.some((name) => name !== "GIT_DIR" && name in process.env);',
  String.raw`process.stdout.write(JSON.stringify({ fixture: "", physical: true, purged }) + "\n");`,
  "",
].join("\n");

await test("the project chooser selects the source runtime, and an unpinned directory is refused", () => {
  const projectRuntime = spawnSync("node", ["--version"], { cwd: repo, encoding: "utf8", env: contextEnv });
  assert.equal(projectRuntime.status, 0, "the chooser did not run the source runtime");
  const expected = spawnSync(process.execPath, ["--version"], { cwd: repo, encoding: "utf8", env: clean });
  assert.equal(projectRuntime.stdout, expected.stdout, "the chooser selected a different runtime");
  const unpinned = spawnSync("node", ["--version"], { cwd: chooser, encoding: "utf8", env: contextEnv });
  assert.equal(unpinned.status, NOT_EXECUTABLE, "runtime chooser control did not reject unpinned cwd");
});

await test("the selector regression runs from the source checkout with the chooser's runtime", () => {
  const selected = spawnSync(process.execPath, ["--test", path.join(repo, SELECTOR_TEST)], {
    cwd: repo,
    encoding: "utf8",
    env: contextEnv,
    timeout: PROBE_TIMEOUT_MS,
  });
  assert.equal(selected.status, 0, `source runtime selection crossed fixture boundary: exit ${selected.status}`);
});

await test("a selector regression run inside a disposable clone with inherited Git selectors purges them and leaves the parent unchanged", () => {
  const caseDir = path.join(work, "selector");
  const parent = path.join(caseDir, "parent");
  const clone = path.join(caseDir, "clone");
  const temporary = path.join(caseDir, "temporary");
  const template = path.join(work, "empty-template");
  for (const directory of [parent, clone, temporary, template]) {
    mkdirSync(directory, { recursive: true });
  }
  /**
   * Runs a Git command against the disposable parent.
   * @param {...string} args
   * @returns {import("node:child_process").SpawnSyncReturns<string>}
   */
  const git = (...args) =>
    spawnSync("git", ["--git-dir", path.join(parent, ".git"), "-C", parent, ...args], { encoding: "utf8", env: clean });
  const init = spawnSync(
    "git",
    ["--git-dir", path.join(parent, ".git"), "--work-tree", parent, "-C", parent, "init", "-q", "--template", template],
    { encoding: "utf8", env: clean }
  );
  assert.equal(init.status, 0, init.stderr);
  assert.equal(realpathSync(git("rev-parse", "--show-toplevel").stdout.trim()), parent);
  writeFileSync(path.join(parent, "sentinel"), "owned disposable parent\n");
  git("add", "sentinel");
  const watched = WATCHED.map((name) => path.join(parent, ".git", name));
  const before = watched.map((file) => digest(file));

  const linked = path.join(parent, ".git/worktrees/owned-clone");
  mkdirSync(linked, { recursive: true });
  writeFileSync(path.join(linked, "commondir"), "../..\n");
  writeFileSync(path.join(linked, "gitdir"), `${path.join(clone, ".git")}\n`);
  writeFileSync(path.join(linked, "HEAD"), readFileSync(path.join(parent, ".git/HEAD")));
  writeFileSync(path.join(clone, ".git"), `gitdir: ${linked}\n`);
  for (const asset of ASSETS) {
    copyIntoClone(clone, asset);
  }
  for (const name of readdirSync(path.join(repo, "scripts/lib"))) {
    if (name.endsWith(".mjs")) {
      copyIntoClone(clone, path.join("scripts/lib", name));
    }
  }
  writeFileSync(path.join(clone, "hippo"), "#!/bin/sh\n");
  markExecutable(path.join(clone, "hippo"));
  writeFileSync(path.join(clone, "hippo.lock"), "");
  writeFileSync(path.join(clone, PROBE), PROBE_BODY);

  /** @type {Record<string, string>} */
  const inherited = {
    ...clean,
    GIT_COMMON_DIR: path.join(parent, ".git"),
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.bare",
    GIT_CONFIG_VALUE_0: "true",
    GIT_DIR: linked,
    GIT_INDEX_FILE: path.join(parent, ".git/index"),
    TMPDIR: temporary,
  };
  if (LOCAL_SELECTORS.has("GIT_SHALLOW_FILE")) {
    inherited.GIT_SHALLOW_FILE = path.join(parent, ".git/shallow");
  }
  if (LOCAL_SELECTORS.has("GIT_IMPLICIT_WORK_TREE")) {
    inherited.GIT_IMPLICIT_WORK_TREE = "0";
  }
  const run = spawnSync(process.execPath, [path.join(clone, PROBE)], {
    cwd: clone,
    encoding: "utf8",
    env: inherited,
    timeout: PROBE_TIMEOUT_MS,
  });
  const after = watched.map((file) => digest(file));
  const checks = run.stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => ({ physical: line.includes('"physical":true'), purged: line.includes('"purged":true') }));
  assert.deepEqual(after, before, "the parent config, index or HEAD changed");
  assert.equal(run.status, 0, `boundary isolation: exit ${run.status}`);
  assert.deepEqual(checks, [{ physical: true, purged: true }], "boundary isolation: the probe did not report a purge");
});
