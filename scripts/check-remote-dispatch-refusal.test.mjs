import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, runEntry as runEntryProcess, withScratch } from "./lib/entry-run.mjs";
import { contractProblem, runRemoteDispatchCheck } from "./lib/remote-dispatch-refusal.mjs";

const root = path.resolve(import.meta.dirname, "..");
const ENTRY = "scripts/check-remote-dispatch-refusal.mjs";
const MODULE = "repo-governance/development/workflow/resource-aware-development/004-remote-dispatch.md";
const ENTRYPOINT = "repo-governance/development/workflow/resource-aware-development.md";
const MAP = "repo-governance/development/workflow/resource-aware-development/README.md";
// Each phrase the module must state. A case removes one at a time and expects the check to refuse it by name.
const PHRASES = [
  "context list",
  "`machines`",
  "context: none",
  "machines: none",
  "invalid",
  "command is unavailable",
  "must not happen",
  "recorded",
  "refusal",
  "Never dispatch to",
  "non-normal",
  "read normal",
  "HIPPO boundary",
  "placed on the target host",
  "before remote work",
  "delete it last",
  "max-worktree",
  "never suffices",
  "no-secrets-in-tracked-files.md",
  "no-machine-specific-values.md",
  "public-outbound-safety.md",
];

/**
 * Runs the check over a fresh copy of the rule files, after an optional edit of that copy. The copy is removed after.
 * @param {(repo: string) => void} [edit]
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
function checkCopy(edit) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "remote-dispatch-"));
  try {
    const repo = path.join(dir, "repo");
    mkdirSync(path.join(repo, "scripts"), { recursive: true });
    copyFileSync(path.join(root, ENTRY), path.join(repo, ENTRY));
    cpSync(path.join(root, "scripts/lib"), path.join(repo, "scripts/lib"), { recursive: true });
    for (const rel of [MODULE, ENTRYPOINT, MAP]) {
      mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      copyFileSync(path.join(root, rel), path.join(repo, rel));
    }
    if (edit !== undefined) {
      edit(repo);
    }
    const run = spawnSync(process.execPath, [ENTRY], { cwd: repo, encoding: "utf8" });
    return { status: run.status, stderr: run.stderr, stdout: run.stdout };
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

/**
 * Rewrites a fixture file the way the shell test did: trailing newlines are dropped, then one is written back.
 * @param {string} repo
 * @param {string} rel
 * @param {(text: string) => string} change
 */
function rewrite(repo, rel, change) {
  const file = path.join(repo, rel);
  const text = readFileSync(file, "utf8").replace(/\n+$/u, "");
  writeFileSync(file, `${change(text)}\n`);
}

await test("the repository rule passes its own check", () => {
  const run = checkCopy();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Remote-dispatch refusal contract: PASS/u);
});

await Promise.all(
  PHRASES.map((phrase) =>
    test(`without ${phrase} the check refuses and names it`, () => {
      const run = checkCopy((repo) => rewrite(repo, MODULE, (text) => text.replaceAll(phrase, "removed")));
      assert.notEqual(run.status, 0, "the check passed");
      assert.ok(run.stderr.includes(phrase), run.stderr);
    })
  )
);

await test("the retired REMOTE_DISPATCH_HOME binding is refused", () => {
  const run = checkCopy((repo) =>
    appendFileSync(path.join(repo, MODULE), "\nSet REMOTE_DISPATCH_HOME to a binding.\n")
  );
  assert.notEqual(run.status, 0, "the check passed");
  assert.ok(run.stderr.includes("REMOTE_DISPATCH_HOME"), run.stderr);
});

await test("a missing module is refused", () => {
  const run = checkCopy((repo) => unlinkSync(path.join(repo, MODULE)));
  assert.notEqual(run.status, 0, "the check passed");
  assert.ok(run.stderr.includes("missing"), run.stderr);
});

await test("an unreadable entrypoint fails closed with a FAIL line", () => {
  const run = checkCopy((repo) => unlinkSync(path.join(repo, ENTRYPOINT)));
  assert.equal(run.status, 1, run.stderr);
  assert.ok(run.stderr.startsWith("FAIL: "), run.stderr);
});

await test("a missing map is refused", () => {
  const run = checkCopy((repo) => unlinkSync(path.join(repo, MAP)));
  assert.equal(run.status, 1, run.stderr);
  assert.ok(run.stderr.startsWith("FAIL: "), run.stderr);
});

/**
 * Copies the three rule files into a fresh root, applies an edit to that copy, and runs the body on it.
 * @param {(repo: string) => void} edit
 * @param {(repo: string) => void} body
 */
function withRules(edit, body) {
  const base = mkdtempSync(path.join(os.tmpdir(), "remote-dispatch-lib-"));
  try {
    const repo = path.join(base, "root");
    for (const rel of [MODULE, ENTRYPOINT, MAP]) {
      mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      copyFileSync(path.join(root, rel), path.join(repo, rel));
    }
    edit(repo);
    body(repo);
  } finally {
    rmSync(base, { force: true, recursive: true });
  }
}

await test("the library finds no problem in the repository's own rule", () => {
  assert.equal(contractProblem(root), undefined);
});

/** @type {Array<[string, (repo: string) => void, string]>} */
const DIRECT_CASES = [
  [
    "the module is missing",
    (repo) => unlinkSync(path.join(repo, MODULE)),
    "remote-dispatch module is missing or unreadable",
  ],
  [
    "the entrypoint is missing",
    (repo) => unlinkSync(path.join(repo, ENTRYPOINT)),
    `${ENTRYPOINT} is missing or unreadable`,
  ],
  [
    "the retired binding is in the module",
    (repo) => appendFileSync(path.join(repo, MODULE), "\nREMOTE_DISPATCH_HOME\n"),
    "the retired REMOTE_DISPATCH_HOME binding is named",
  ],
  [
    "the retired binding is in the entrypoint",
    (repo) => appendFileSync(path.join(repo, ENTRYPOINT), "\nREMOTE_DISPATCH_HOME\n"),
    "the retired REMOTE_DISPATCH_HOME binding is named",
  ],
  [
    "a module phrase is missing",
    (repo) => rewrite(repo, MODULE, (text) => text.replaceAll("context list", "x")),
    `${MODULE} does not state ¤context list¤`,
  ],
  [
    "the entrypoint lacks the 004 link",
    (repo) => rewrite(repo, ENTRYPOINT, (text) => text.replaceAll("004-remote-dispatch.md", "x")),
    `${ENTRYPOINT} does not state ¤004-remote-dispatch.md¤`,
  ],
  [
    "the entrypoint lacks the guard sentence",
    (repo) => rewrite(repo, ENTRYPOINT, (text) => text.replaceAll("single guard sits on the target host", "x")),
    `${ENTRYPOINT} does not state ¤single guard sits on the target host¤`,
  ],
  ["the map is missing", (repo) => unlinkSync(path.join(repo, MAP)), `${MAP} is missing or unreadable`],
  [
    "the map lacks the 004 link",
    (repo) => rewrite(repo, MAP, (text) => text.replaceAll("004-remote-dispatch.md", "x")),
    `${MAP} does not state ¤004-remote-dispatch.md¤`,
  ],
];
await Promise.all(
  DIRECT_CASES.map(([title, edit, expected]) =>
    test(`the library names the problem when ${title}`, () => {
      withRules(edit, (repo) => {
        assert.equal(contractProblem(repo), expected.replaceAll("¤", "`"));
      });
    })
  )
);

await test("the runner prints the pass line, and a FAIL line with the reason", () => {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  /** @type {{ err: (text: string) => void, out: (text: string) => void }} */
  const io = { err: (text) => err.push(text), out: (text) => out.push(text) };
  assert.equal(runRemoteDispatchCheck({ io, root }), 0);
  assert.deepEqual(out, ["Remote-dispatch refusal contract: PASS\n"]);
  withRules(
    (repo) => unlinkSync(path.join(repo, MAP)),
    (repo) => {
      assert.equal(runRemoteDispatchCheck({ io, root: repo }), 1);
    }
  );
  assert.equal(err.length, 1);
  assert.ok(err.join("").startsWith("FAIL: "), err.join(""));
});

await test("the entry passes this checkout's remote-dispatch contract, through its own process", () => {
  withScratch((dir) => {
    const run = runEntryProcess("scripts/check-remote-dispatch-refusal.mjs", { env: hermeticEnv(dir) });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "Remote-dispatch refusal contract: PASS\n");
  });
});
