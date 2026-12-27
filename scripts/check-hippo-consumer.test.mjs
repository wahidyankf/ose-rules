import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  appendFileSync,
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, REPO_ROOT, runEntry as runEntryProcess, withScratch } from "./lib/entry-run.mjs";
import { consumerProblem, runHippoConsumerCheck } from "./lib/hippo-consumer.mjs";

const root = path.resolve(import.meta.dirname, "..");
const ENTRY = "scripts/check-hippo-consumer.mjs";
const RESOURCE_RULE = "repo-governance/development/workflow/resource-aware-development.md";
const CONSUMER_FILES = [
  ".gitignore",
  "AGENTS.md",
  "README.md",
  "hippo",
  "hippo.identity.json",
  "hippo.local.json.example",
  "hippo.lock",
  "package.json",
  "repo-governance/development/workflow/integration-path.md",
  RESOURCE_RULE,
];
const RESOURCE_PHRASES = [
  "exit `124`",
  "schema-1 `never-started` receipt",
  "exit `125`",
  "never retry blindly",
  "namespaced reason on stderr",
  "read the Hippo repository at the commit",
  "in `hippo.lock`, then align",
  "worktree-local wrapper",
  "./hippo status",
  "30 days",
];
// The git double runs the real git, unless an argument holds STUB_GIT_FAIL, then it fails with status 2.
const GIT_STUB = [
  'const { spawnSync } = require("node:child_process");',
  "const args = process.argv.slice(2);",
  'const fail = process.env.STUB_GIT_FAIL ?? "";',
  'if (fail !== "" && args.some((arg) => arg.includes(fail))) {',
  "  process.stderr.write(`fatal: stub search failure\n`);",
  "  process.exitCode = 2;",
  "} else {",
  '  process.exitCode = spawnSync(process.env.REAL_GIT, args, { stdio: "inherit" }).status ?? 1;',
  "}",
  "",
].join("\n");
const MODE_EXECUTABLE = 0o755;
const GIT_FAILED = 2;
const PROBE_SEPARATOR = " ";
const DOUBLE_GUARD = ["./hippo", "run", "--class", "ephemeral", "--resource-tier", "light", "--", "npm", "test"].join(
  PROBE_SEPARATOR
);

/**
 * @param {string} file
 * @returns {boolean}
 */
function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds an executable on PATH, as the shell resolves a bare command name.
 * @param {string} name
 * @returns {string}
 */
function realCommand(name) {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, name);
    if (isExecutable(candidate)) {
      return candidate;
    }
  }
  throw new Error(`${name} is not on PATH`);
}

const REAL_GIT = realCommand("git");

/**
 * The environment of a test child: Git's selector variables and global config are removed.
 * @param {Record<string, string>} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
function isolatedEnv(extra = {}) {
  const selectors = execFileSync(REAL_GIT, ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !selectors.includes(name)));
  return {
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_SYSTEM: os.devNull,
    ...env,
    ...extra,
  };
}

/**
 * Builds a Git repository holding the consumer files, the entry, and its library.
 * @param {string} dir
 * @returns {string} the repository root
 */
function consumerFixture(dir) {
  const repo = path.join(dir, "repo");
  mkdirSync(path.join(repo, "scripts"), { recursive: true });
  copyFileSync(path.join(root, ENTRY), path.join(repo, ENTRY));
  cpSync(path.join(root, "scripts/lib"), path.join(repo, "scripts/lib"), { recursive: true });
  for (const name of CONSUMER_FILES) {
    mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    copyFileSync(path.join(root, name), path.join(repo, name));
  }
  mkdirSync(path.join(repo, ".github/workflows"), { recursive: true });
  writeFileSync(path.join(repo, ".github/workflows/ci.yml"), "name: synthetic\n");
  mkdirSync(path.join(repo, ".husky"));
  writeFileSync(path.join(repo, ".husky/pre-commit"), "synthetic\n");
  execFileSync(REAL_GIT, ["init", "-q", repo], { env: isolatedEnv() });
  execFileSync(REAL_GIT, ["-C", repo, "add", "-A"], { env: isolatedEnv() });
  return repo;
}

/**
 * Runs the check over a fresh fixture after an edit. The git double is placed first on PATH.
 * @param {(repo: string) => void} edit
 * @param {string} gitFail - an argument fragment that makes the double fail its git call
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
function caseRun(edit, gitFail) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hippo-consumer-"));
  try {
    const repo = consumerFixture(dir);
    edit(repo);
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "git"), `#!${process.execPath}\n${GIT_STUB}`);
    chmodSync(path.join(bin, "git"), MODE_EXECUTABLE);
    const env = isolatedEnv({
      PATH: bin + path.delimiter + (process.env.PATH ?? ""),
      REAL_GIT,
      STUB_GIT_FAIL: gitFail,
    });
    const run = spawnSync(process.execPath, [ENTRY], { cwd: repo, encoding: "utf8", env });
    return { status: run.status, stderr: run.stderr, stdout: run.stdout };
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

/**
 * Replaces a phrase in a fixture file, as the shell test did. The file must hold the phrase.
 * @param {string} repo
 * @param {string} rel
 * @param {string} phrase
 * @param {string} [replacement]
 */
function mutate(repo, rel, phrase, replacement = "removed") {
  const file = path.join(repo, rel);
  const content = readFileSync(file, "utf8").replace(/\n+$/u, "");
  assert.ok(content.includes(phrase), `the phrase is not in ${rel}`);
  writeFileSync(file, `${content.replaceAll(phrase, replacement)}\n`);
}

/**
 * Declares a case that the check must refuse with a FAIL line naming the reason.
 * @param {string} title
 * @param {(repo: string) => void} edit
 * @param {string} reason
 * @param {string} [gitFail]
 */
async function refusal(title, edit, reason, gitFail = "") {
  await test(title, () => {
    const run = caseRun(edit, gitFail);
    assert.notEqual(run.status, 0, "the check passed");
    assert.ok(run.stderr.includes("FAIL: "), `no FAIL: reason was printed: ${run.stderr}`);
    assert.ok(run.stderr.includes(reason), run.stderr);
  });
}

await test("the repository's own consumer files pass", () => {
  const run = caseRun(() => {
    // Nothing to change in this fixture.
  }, "");
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.includes("PASS"), run.stdout);
});

await refusal(
  "the identity schema is refused",
  (repo) => mutate(repo, "hippo.identity.json", '"schemaVersion": 1', '"schemaVersion": 2'),
  "hippo.identity.json does not declare"
);
await refusal(
  "the local example tiers are refused",
  (repo) => mutate(repo, "hippo.local.json.example", '"heavy": {', '"heavier": {'),
  "hippo.local.json.example does not declare"
);
await refusal(
  "the lock version is refused",
  (repo) => mutate(repo, "hippo.lock", "version=v", "version=x"),
  "does not pin a version"
);
await refusal(
  "the lock commit is refused",
  (repo) => mutate(repo, "hippo.lock", "commit=", "commit=x"),
  "does not pin a 40-character commit"
);
await refusal(
  "the hippo identity variable is refused",
  (repo) => mutate(repo, "hippo", "HIPPO_DEFAULT_IDENTITY", "HIPPO_OTHER_IDENTITY"),
  "the hippo script does not name HIPPO_DEFAULT_IDENTITY"
);
await refusal(
  "the common Git directory is refused",
  (repo) => mutate(repo, "hippo", "--path-format=absolute --git-common-dir", "--git-common-dir"),
  "does not resolve the common Git directory"
);
await refusal(
  "an unignored worktrees directory is refused",
  (repo) => mutate(repo, ".gitignore", "worktrees/", "scratch/"),
  "does not ignore the worktrees/ directory"
);
await refusal(
  "the integration path is refused",
  (repo) =>
    mutate(
      repo,
      "repo-governance/development/workflow/integration-path.md",
      "{repository location}/worktrees/<task>",
      "elsewhere"
    ),
  "integration-path.md does not state"
);
await Promise.all(
  RESOURCE_PHRASES.map((phrase) =>
    refusal(
      `the resource rule without ${phrase} is refused`,
      (repo) => mutate(repo, RESOURCE_RULE, phrase),
      `does not state ${phrase}`
    )
  )
);
await refusal(
  "the format script is refused",
  (repo) => mutate(repo, "package.json", '"format": "oxfmt --write ."', '"format": "oxfmt --check ."'),
  "package.json does not set the format script"
);
await refusal(
  "the check:complete script is refused",
  (repo) => mutate(repo, "package.json", "scripts/check-complete.mjs", "scripts/check-other.mjs"),
  "package.json does not run"
);
await refusal(
  "the AGENTS adapter generation is refused",
  (repo) => mutate(repo, "AGENTS.md", "./rhino harness adapters generate", "./rhino harness adapters list"),
  "AGENTS.md does not name"
);
await refusal(
  "the README adapter validation is refused",
  (repo) => mutate(repo, "README.md", "./rhino harness adapters validate", "./rhino harness adapters check"),
  "README.md does not name"
);
await refusal(
  "a CI surface run named by a document is refused",
  (repo) => appendFileSync(path.join(repo, "README.md"), "Run ./rhino gate run --surface ci.\n"),
  "directly: README.md"
);
await refusal(
  "a CI surface run by a hook is refused",
  (repo) => appendFileSync(path.join(repo, ".husky/pre-commit"), "gate run --surface ci\n"),
  "directly: .husky/pre-commit"
);
await refusal(
  "a search that cannot run is refused",
  (repo) => rmSync(path.join(repo, ".husky"), { recursive: true }),
  "could not run (grep status 2)"
);
await refusal(
  "a HIPPO tier search that cannot run is refused",
  () => {
    // Nothing to change in this fixture.
  },
  "missing --resource-tier could not run (git grep status 2)",
  "--class (ephemeral"
);
await refusal(
  "a HIPPO command without --resource-tier is refused",
  (repo) =>
    appendFileSync(
      path.join(repo, "README.md"),
      `${["./hippo", "run", "--class", "service"].join(PROBE_SEPARATOR)} -- true\n`
    ),
  "HIPPO commands missing --resource-tier"
);
await refusal(
  "a HIPPO command that double-guards npm test is refused",
  (repo) => appendFileSync(path.join(repo, "README.md"), `${DOUBLE_GUARD}\n`),
  "HIPPO commands double-guard package scripts"
);
await refusal(
  "a double-guard search that cannot run is refused",
  () => {
    // Nothing to change in this fixture.
  },
  "double-guarding package scripts could not run (git grep status 2)",
  "npm (run|test)"
);

/**
 * Builds a root holding the consumer files, the CI surface files, and the hook, applies an edit, and runs a body.
 * @param {(repo: string) => void} edit
 * @param {(repo: string) => void} body
 */
function withConsumer(edit, body) {
  const base = mkdtempSync(path.join(os.tmpdir(), "hippo-consumer-lib-"));
  try {
    const repo = path.join(base, "root");
    for (const name of CONSUMER_FILES) {
      mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
      copyFileSync(path.join(root, name), path.join(repo, name));
    }
    mkdirSync(path.join(repo, ".github/workflows"), { recursive: true });
    writeFileSync(path.join(repo, ".github/workflows/ci.yml"), "name: synthetic\n");
    mkdirSync(path.join(repo, ".husky"));
    writeFileSync(path.join(repo, ".husky/pre-commit"), "synthetic\n");
    edit(repo);
    body(repo);
  } finally {
    rmSync(base, { force: true, recursive: true });
  }
}

/**
 * A search double: the tier search and the double-guard search each answer with their own status and lines.
 * @param {number} tierStatus
 * @param {string} tierStdout
 * @param {number} nestedStatus
 * @param {string} nestedStdout
 * @returns {(command: string, args: readonly string[]) => { status: number, stderr: string, stdout: string }}
 */
function searchDouble(tierStatus, tierStdout, nestedStatus, nestedStdout) {
  return (command, args) => {
    const isTier = args.some((arg) => arg.includes("(ephemeral|service|transactional)"));
    return isTier
      ? { status: tierStatus, stderr: "", stdout: tierStdout }
      : { status: nestedStatus, stderr: "", stdout: nestedStdout };
  };
}

const PASSING_SEARCH = searchDouble(1, "", 1, "");

await test("the library finds no problem in the repository's own consumer files", () => {
  assert.equal(consumerProblem(root, PASSING_SEARCH), undefined);
});

await test("a tier search that cannot run is named with its status", () => {
  assert.equal(
    consumerProblem(root, searchDouble(GIT_FAILED, "", 1, "")),
    "the search for HIPPO commands missing --resource-tier could not run (git grep status 2)"
  );
});

await test("a tier hit without --resource-tier is listed, and a hit with it is not", () => {
  const listed = `a.md:1:\`${["./", "hippo"].join("")} run --class service -- x\``;
  assert.equal(
    consumerProblem(
      root,
      searchDouble(0, `${listed}\nb.md:2:\`./hippo run --class service --resource-tier light\``, 1, "")
    ),
    `HIPPO commands missing --resource-tier:\n${listed}`
  );
  assert.equal(consumerProblem(root, searchDouble(0, "b.md:2:`--resource-tier light`", 1, "")), undefined);
});

await test("a double-guard hit is listed, and a search that cannot run is named", () => {
  assert.equal(
    consumerProblem(root, searchDouble(1, "", 0, "c.md:3:`npm test`\n")),
    "HIPPO commands double-guard package scripts:\nc.md:3:`npm test`"
  );
  assert.equal(
    consumerProblem(root, searchDouble(1, "", GIT_FAILED, "")),
    "the search for HIPPO commands double-guarding package scripts could not run (git grep status 2)"
  );
});

/** @type {Array<[string, (repo: string) => void, string]>} */
const CONSUMER_CASES = [
  [
    "the identity is not JSON",
    (repo) => writeFileSync(path.join(repo, "hippo.identity.json"), "{"),
    "hippo.identity.json does not declare schemaVersion 1 and source ose-rules",
  ],
  [
    "the identity is not an object",
    (repo) => writeFileSync(path.join(repo, "hippo.identity.json"), '"text"'),
    "hippo.identity.json does not declare schemaVersion 1 and source ose-rules",
  ],
  [
    "a local tier is false",
    (repo) =>
      writeFileSync(
        path.join(repo, "hippo.local.json.example"),
        JSON.stringify({ coordination: { tiers: { heavy: {}, light: false, standard: {} } }, schemaVersion: 3 })
      ),
    "hippo.local.json.example does not declare schemaVersion 3 with the light, standard, and heavy tiers",
  ],
  [
    "the lock file is missing",
    (repo) => unlinkSync(path.join(repo, "hippo.lock")),
    "hippo.lock does not pin a version as vMAJOR.MINOR.PATCH",
  ],
  [
    "the hippo script lost its identity variable",
    (repo) => writeFileSync(path.join(repo, "hippo"), "no identity here\n"),
    "the hippo script does not name HIPPO_DEFAULT_IDENTITY",
  ],
  [
    "the gitignore lost its worktrees line",
    (repo) => writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n"),
    ".gitignore does not ignore the worktrees/ directory",
  ],
  [
    "the integration path is missing",
    (repo) => unlinkSync(path.join(repo, "repo-governance/development/workflow/integration-path.md")),
    "repo-governance/development/workflow/integration-path.md does not state {repository location}/worktrees/<task>",
  ],
  [
    "a resource phrase is missing",
    (repo) => mutate(repo, RESOURCE_RULE, "30 days", "x"),
    `${RESOURCE_RULE} does not state 30 days`,
  ],
  [
    "the format script is not the expected one",
    (repo) =>
      writeFileSync(
        path.join(repo, "package.json"),
        JSON.stringify({
          scripts: {
            "check:complete":
              "./hippo run --class ephemeral --resource-tier heavy --disk-path . -- node ./scripts/check-complete.mjs",
            format: "x",
          },
        })
      ),
    "package.json does not set the format script to oxfmt --write .",
  ],
  [
    "the check:complete script is not a string",
    (repo) =>
      writeFileSync(
        path.join(repo, "package.json"),
        JSON.stringify({ scripts: { "check:complete": 1, format: "oxfmt --write ." } })
      ),
    "package.json does not run scripts/check-complete.mjs under the heavy ephemeral HIPPO class",
  ],
  [
    "the AGENTS file lacks the adapter command",
    (repo) => writeFileSync(path.join(repo, "AGENTS.md"), "text\n"),
    "AGENTS.md does not name ./rhino harness adapters generate",
  ],
  [
    "the README lacks the adapter command",
    (repo) => writeFileSync(path.join(repo, "README.md"), "text\n"),
    "README.md does not name ./rhino harness adapters validate",
  ],
  [
    "a CI surface file names the command",
    (repo) => writeFileSync(path.join(repo, "README.md"), "./rhino harness adapters validate\ngate run --surface ci\n"),
    "these files run 'gate run --surface ci' directly: README.md",
  ],
  [
    "a CI surface path cannot be read",
    (repo) => rmSync(path.join(repo, ".husky"), { force: true, recursive: true }),
    "the search for 'gate run --surface ci' could not run (grep status 2)",
  ],
];
await Promise.all(
  CONSUMER_CASES.map(([title, edit, expected]) =>
    test(`the library names the problem when ${title}`, () => {
      withConsumer(edit, (repo) => {
        assert.equal(consumerProblem(repo, PASSING_SEARCH), expected);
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
  assert.equal(runHippoConsumerCheck({ io, root, search: PASSING_SEARCH }), 0);
  assert.deepEqual(out, ["HIPPO consumer and worktree containment: PASS\n"]);
  withConsumer(
    (repo) => unlinkSync(path.join(repo, "hippo.lock")),
    (repo) => {
      assert.equal(runHippoConsumerCheck({ io, root: repo, search: PASSING_SEARCH }), 1);
    }
  );
  assert.ok(err.join("").startsWith("FAIL: "), err.join(""));
});

/**
 * A stream sink that keeps every text written to it.
 * @param {string[]} lines
 * @returns {(text: string) => number}
 */
function sinkOf(lines) {
  return (text) => lines.push(text);
}

await test("the entry prints the verdict the library gives for this checkout, with the same status", () => {
  withScratch((dir) => {
    /** @type {string[]} */
    const out = [];
    /** @type {string[]} */
    const err = [];
    const status = runHippoConsumerCheck({ io: { err: sinkOf(err), out: sinkOf(out) }, root: REPO_ROOT });
    const run = runEntryProcess("scripts/check-hippo-consumer.mjs", { env: hermeticEnv(dir) });
    assert.equal(run.status, status);
    assert.equal(run.stdout, out.join(""));
    assert.equal(run.stderr, err.join(""));
  });
});
