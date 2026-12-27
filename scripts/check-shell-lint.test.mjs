import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, runEntry as runEntryProcess, withScratch } from "./lib/entry-run.mjs";
import { runShellLint } from "./lib/shell-lint.mjs";

const root = path.resolve(import.meta.dirname, "..");
const ENTRY = "scripts/check-shell-lint.mjs";
const EXIT_FAILED = 1;
const EXIT_UNUSABLE = 2;
const EXIT_VERSION_CALL = 5;
const EXIT_SHFMT_CALL = 6;
const MODE_EXECUTABLE = 0o755;
const MODE_UNREADABLE = 0o000;
const SHELLCHECK_OK = {
  runStatus: 0,
  version: "ShellCheck - shell script analysis tool\nversion: 0.11.0\nlicense: GPLv3+\n",
  versionStatus: 0,
};
const SHFMT_OK = { runStatus: 0, version: "v3.14.1\n", versionStatus: 0 };
const SHFMT_ARGS_SH = "shfmt -d -ln posix -- ";
const SHELLCHECK_SH = "shellcheck --shell=sh --severity=style --enable=all ";

// The double writes its own configuration in, so each test sets how the tool answers and what it logs.
const DOUBLE_BODY = [
  'const fs = require("node:fs");',
  "const args = process.argv.slice(2);",
  'if (args[0] === "--version") {',
  "  process.stdout.write(cfg.version);",
  "  process.exitCode = cfg.versionStatus;",
  "} else {",
  String.raw`  fs.appendFileSync(cfg.log, [cfg.name, ...args].join(" ") + "\n");`,
  "  process.exitCode = cfg.runStatus;",
  "}",
  "",
].join("\n");

/**
 * Finds an executable on PATH, as the shell resolves a bare command name.
 * @param {string} name
 * @returns {string}
 */
function realCommand(name) {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here; keep looking.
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
 * Writes a tool double whose version answer and run status come from its configuration.
 * @param {string} bin
 * @param {string} name
 * @param {Record<string, unknown>} config
 * @param {string} log
 */
function writeTool(bin, name, config, log) {
  const configuration = { ...config, log, name };
  writeFileSync(
    path.join(bin, name),
    `#!${process.execPath}\nconst cfg = ${JSON.stringify(configuration)};\n${DOUBLE_BODY}`
  );
  chmodSync(path.join(bin, name), MODE_EXECUTABLE);
}

/**
 * Runs the shell lint over a fixture repository with the given files and tool doubles.
 * @param {{
 *   afterAdd?: (repo: string) => void,
 *   files?: Record<string, string>,
 *   git?: boolean,
 *   links?: Record<string, string>,
 *   omit?: string[],
 *   shellcheck?: Record<string, unknown>,
 *   shfmt?: Record<string, unknown>,
 * }} spec
 * @returns {{ status: number | null, stdout: string, stderr: string, log: string }}
 */
function scenario(spec) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "shell-lint-"));
  try {
    const repo = path.join(dir, "repo");
    const bin = path.join(dir, "bin");
    const log = path.join(dir, "tool.log");
    mkdirSync(repo);
    mkdirSync(bin);
    writeFileSync(log, "");
    symlinkSync(REAL_GIT, path.join(bin, "git"));
    const omit = spec.omit ?? [];
    if (!omit.includes("shellcheck")) {
      writeTool(bin, "shellcheck", { ...SHELLCHECK_OK, ...spec.shellcheck }, log);
    }
    if (!omit.includes("shfmt")) {
      writeTool(bin, "shfmt", { ...SHFMT_OK, ...spec.shfmt }, log);
    }
    mkdirSync(path.join(repo, "scripts"), { recursive: true });
    copyFileSync(path.join(root, ENTRY), path.join(repo, ENTRY));
    cpSync(path.join(root, "scripts/lib"), path.join(repo, "scripts/lib"), { recursive: true });
    for (const [rel, text] of Object.entries(spec.files ?? {})) {
      mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      writeFileSync(path.join(repo, rel), text);
    }
    for (const [rel, target] of Object.entries(spec.links ?? {})) {
      symlinkSync(target, path.join(repo, rel));
    }
    if (spec.git !== false) {
      execFileSync(REAL_GIT, ["init", "-q", repo], { env: isolatedEnv() });
      execFileSync(REAL_GIT, ["-C", repo, "add", "-A"], { env: isolatedEnv() });
    }
    if (spec.afterAdd !== undefined) {
      spec.afterAdd(repo);
    }
    const run = spawnSync(process.execPath, [ENTRY], { cwd: repo, encoding: "utf8", env: { PATH: bin } });
    return { log: readFileSync(log, "utf8"), status: run.status, stderr: run.stderr, stdout: run.stdout };
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

await test("a missing shfmt is refused with exit 2", () => {
  const run = scenario({ omit: ["shfmt"] });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(run.stderr.includes("shfmt is not installed; install shfmt 3.14.1"), run.stderr);
});

await test("a missing ShellCheck is refused with exit 2", () => {
  const run = scenario({ omit: ["shellcheck"] });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(run.stderr.includes("shellcheck is not installed; install ShellCheck 0.11.0"), run.stderr);
});

await test("a ShellCheck of another version is refused with exit 2", () => {
  const run = scenario({ shellcheck: { version: "version: 0.10.0\n" } });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(run.stderr.includes("ShellCheck 0.11.0 is required, found 0.10.0"), run.stderr);
});

await test("a ShellCheck that prints no version line is refused as none", () => {
  const run = scenario({ shellcheck: { version: "" } });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(run.stderr.includes("found none"), run.stderr);
});

await test("a ShellCheck whose version call fails reports that status", () => {
  const run = scenario({ shellcheck: { versionStatus: EXIT_VERSION_CALL } });
  assert.equal(run.status, EXIT_VERSION_CALL);
});

await test("a shfmt of another version is refused with exit 2", () => {
  const run = scenario({ files: { "a.sh": "#!/bin/bash\n" }, shfmt: { version: "v3.13.0\n" } });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(run.stderr.includes("shfmt 3.14.1 is required, found v3.13.0"), run.stderr);
});

await test("a shfmt whose version call fails reports that status", () => {
  const run = scenario({ files: { "a.sh": "#!/bin/bash\n" }, shfmt: { versionStatus: EXIT_SHFMT_CALL } });
  assert.equal(run.status, EXIT_SHFMT_CALL);
});

await test("a tree with no tracked shell file is refused with exit 2", () => {
  const run = scenario({ files: { "README.md": "text\n" } });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(run.stderr.includes("no tracked shell files were found"), run.stderr);
});

await test("a directory that is not a Git repository lists no files and is refused", () => {
  const run = scenario({ files: { "tool.sh": "#!/bin/bash\n" }, git: false });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(run.stderr.includes("no tracked shell files were found"), run.stderr);
});

await test("each file is linted in the dialect it declares, and fixtures and non-shell files are skipped", () => {
  const run = scenario({
    files: {
      ".husky/pre-commit": "#!/usr/bin/env bash\n",
      "README.md": "text\n",
      "bashdir.sh": "#!/bin/bash -e\necho hi\n",
      "directive.sh": "#!/bin/bash\n# shellcheck shell=sh   \necho hi\n",
      "hook-zsh": "#!/usr/bin/zsh\n",
      "posix.sh": "#!/bin/sh\necho hi\n",
      "spaced.sh": "#! /usr/bin/env sh\necho hi\n",
      "specs/fixtures/x.sh": "#!/bin/bash\n",
      "tool.sh": "#!/usr/bin/env bash\necho hi\n",
    },
    links: { linked: "tool.sh" },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(
    run.log,
    [
      `${SHELLCHECK_SH}directive.sh posix.sh spaced.sh`,
      `${SHFMT_ARGS_SH}directive.sh posix.sh spaced.sh`,
      "shellcheck --shell=bash --severity=style --enable=all .husky/pre-commit bashdir.sh linked tool.sh",
      "shfmt -d -ln bash -- .husky/pre-commit bashdir.sh linked tool.sh",
      "",
    ].join("\n")
  );
});

await test("a shell file whose dialect cannot be told is refused with exit 2", () => {
  const run = scenario({ files: { "odd.sh": "echo hi\n" } });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(run.stderr.includes("cannot tell the dialect of odd.sh"), run.stderr);
});

await test("a tracked shell file deleted from the tree fails closed with exit 1", () => {
  const run = scenario({
    afterAdd: (repo) => rmSync(path.join(repo, "gone.sh")),
    files: { "gone.sh": "#!/bin/bash\n" },
  });
  assert.equal(run.status, EXIT_FAILED);
  assert.ok(run.stderr.includes("cannot read gone.sh"), run.stderr);
});

await test("a ShellCheck finding stops the run with its status before shfmt", () => {
  const run = scenario({ files: { "a.sh": "#!/bin/bash\n" }, shellcheck: { runStatus: EXIT_FAILED } });
  assert.equal(run.status, EXIT_FAILED);
  assert.equal(run.log, "shellcheck --shell=bash --severity=style --enable=all a.sh\n");
});

await test("a shfmt finding is reported with its status after ShellCheck passes", () => {
  const run = scenario({ files: { "a.sh": "#!/bin/bash\n" }, shfmt: { runStatus: EXIT_FAILED } });
  assert.equal(run.status, EXIT_FAILED);
  assert.equal(
    run.log,
    ["shellcheck --shell=bash --severity=style --enable=all a.sh", "shfmt -d -ln bash -- a.sh", ""].join("\n")
  );
});

await test("a clean tree passes with exit 0", () => {
  const run = scenario({ files: { "a.sh": "#!/bin/bash\n" } });
  assert.equal(run.status, 0, run.stderr);
});

/**
 * Builds a root with files, and a PATH directory holding the named tool stand-ins as executables.
 * @param {Record<string, string>} files
 * @param {(root: string) => void} [extra] - runs after the files are written, for links and modes
 * @returns {{ base: string, root: string, bin: string }}
 */
function lintRoot(files, extra) {
  const base = mkdtempSync(path.join(os.tmpdir(), "shell-lint-lib-"));
  const dirRoot = path.join(base, "root");
  const bin = path.join(base, "bin");
  mkdirSync(dirRoot);
  mkdirSync(bin);
  for (const name of ["shellcheck", "shfmt"]) {
    writeFileSync(path.join(bin, name), "#!/bin/sh\n");
    chmodSync(path.join(bin, name), MODE_EXECUTABLE);
  }
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dirRoot, rel)), { recursive: true });
    writeFileSync(path.join(dirRoot, rel), text);
  }
  if (extra !== undefined) {
    extra(dirRoot);
  }
  return { base, bin, root: dirRoot };
}

/**
 * The commands a lint run uses, answered from the given values, with every run recorded.
 * @param {{ shellcheckVersion?: string, shellcheckStatus?: number, listing?: string, listingStatus?: number,
 *   shfmtVersion?: string, shfmtStatus?: number, runStatus?: Record<string, number> }} answers
 * @returns {{ commands: NonNullable<Parameters<typeof runShellLint>[0]["commands"]>, runs: string[] }}
 */
function lintCommands(answers) {
  /** @type {string[]} */
  const runs = [];
  return {
    commands: {
      captureSync: (command) => {
        if (command === "shellcheck") {
          return {
            status: answers.shellcheckStatus ?? 0,
            stderr: "",
            stdout: answers.shellcheckVersion ?? "version: 0.11.0\n",
          };
        }
        if (command === "shfmt") {
          return { status: answers.shfmtStatus ?? 0, stderr: "", stdout: answers.shfmtVersion ?? "v3.14.1\n" };
        }
        return { status: answers.listingStatus ?? 0, stderr: "", stdout: answers.listing ?? "a.sh" };
      },
      inheritSync: (command, args) => {
        runs.push([command, ...args].join(" "));
        return answers.runStatus?.[command] ?? 0;
      },
    },
    runs,
  };
}

/**
 * Runs the lint library over a root with the commands and PATH of a case.
 * @param {ReturnType<typeof lintRoot>} made
 * @param {Parameters<typeof lintCommands>[0]} answers
 * @param {string} [pathValue] - a PATH to use instead of the stand-in directory
 * @returns {{ err: string, runs: string[], status: number }}
 */
function lintWith(made, answers, pathValue) {
  /** @type {{ err: string[], out: string[] }} */
  const sink = { err: [], out: [] };
  const { commands, runs } = lintCommands(answers);
  const status = runShellLint({
    commands,
    env: { PATH: pathValue ?? made.bin },
    io: { err: (text) => sink.err.push(text), out: (text) => sink.out.push(text) },
    root: made.root,
  });
  return { err: sink.err.join(""), runs, status };
}

await test("the library refuses a missing shfmt, and a missing ShellCheck, with exit 2", () => {
  const made = lintRoot({ "a.sh": "#!/bin/bash\n" });
  try {
    const empty = path.join(made.base, "empty");
    mkdirSync(empty);
    assert.equal(lintWith(made, {}, empty).status, EXIT_UNUSABLE);
    const onlyShfmt = path.join(made.base, "only-shfmt");
    mkdirSync(onlyShfmt);
    writeFileSync(path.join(onlyShfmt, "shfmt"), "x");
    chmodSync(path.join(onlyShfmt, "shfmt"), MODE_EXECUTABLE);
    const run = lintWith(made, {}, onlyShfmt);
    assert.equal(run.status, EXIT_UNUSABLE);
    assert.ok(run.err.includes("shellcheck is not installed"), run.err);
  } finally {
    rmSync(made.base, { force: true, recursive: true });
  }
});

await test("the library finds a tool through an empty or missing PATH entry", () => {
  const made = lintRoot({ "a.sh": "#!/bin/bash\n" }, (dirRoot) => {
    writeFileSync(path.join(dirRoot, "plain-shfmt"), "x");
  });
  try {
    const plain = path.join(made.base, "plain");
    mkdirSync(plain);
    writeFileSync(path.join(plain, "shfmt"), "x");
    writeFileSync(path.join(plain, "shellcheck"), "x");
    const run = lintWith(made, {}, `:${path.join(made.base, "missing")}:${made.bin}`);
    assert.equal(run.status, 0, run.err);
    assert.equal(lintWith(made, {}, plain).status, EXIT_UNUSABLE);
  } finally {
    rmSync(made.base, { force: true, recursive: true });
  }
});

await test("the library reports a version call that fails, and a version that is wrong", () => {
  const made = lintRoot({ "a.sh": "#!/bin/bash\n" });
  try {
    assert.equal(lintWith(made, { shellcheckStatus: EXIT_VERSION_CALL }).status, EXIT_VERSION_CALL);
    assert.equal(lintWith(made, { shellcheckVersion: "version: 0.10.0\nother\n" }).status, EXIT_UNUSABLE);
    assert.equal(lintWith(made, { shellcheckVersion: "" }).status, EXIT_UNUSABLE);
    assert.equal(lintWith(made, { shfmtStatus: EXIT_SHFMT_CALL }).status, EXIT_SHFMT_CALL);
    assert.equal(lintWith(made, { shfmtVersion: "v3.13.0\n" }).status, EXIT_UNUSABLE);
    const noShfmt = lintWith(made, { shfmtVersion: "" });
    assert.ok(noShfmt.err.includes("found none"), noShfmt.err);
  } finally {
    rmSync(made.base, { force: true, recursive: true });
  }
});

await test("the library lints each listed shell file in its dialect and skips what is not one", () => {
  const files = {
    "README.md": "text\n",
    "bashdir.sh": "#!/bin/bash -e\necho hi\n",
    "dir/inside": "text\n",
    "directive.sh": "#!/bin/bash\n# shellcheck shell=sh\necho hi\n",
    hook: "#!/usr/bin/env bash\n",
    "noline.sh": "#!/bin/bash",
    "posix.sh": "#!/bin/sh\necho hi\n",
    "shebang-empty": "",
    "specs/fixtures/x.sh": "#!/bin/bash\n",
    unreadable: "#!/bin/bash\n",
    "zsh-hook": "#!/usr/bin/zsh\n",
  };
  const made = lintRoot(files, (dirRoot) => {
    mkdirSync(path.join(dirRoot, "a-dir.d"));
    symlinkSync("nowhere-target", path.join(dirRoot, "dangling"));
    symlinkSync("hook", path.join(dirRoot, "alias"));
    chmodSync(path.join(dirRoot, "unreadable"), MODE_UNREADABLE);
  });
  try {
    const listing = [
      "",
      "bashdir.sh",
      "directive.sh",
      "posix.sh",
      "noline.sh",
      "README.md",
      "specs/fixtures/x.sh",
      "zsh-hook",
      "a-dir.d",
      "dangling",
      "alias",
      "dir/inside",
      "hook",
      "shebang-empty",
      "unreadable",
    ].join("\0");
    const run = lintWith(made, { listing });
    assert.equal(run.status, 0, run.err);
    assert.deepEqual(run.runs, [
      "shellcheck --shell=sh --severity=style --enable=all directive.sh posix.sh",
      "shfmt -d -ln posix -- directive.sh posix.sh",
      "shellcheck --shell=bash --severity=style --enable=all bashdir.sh noline.sh alias hook",
      "shfmt -d -ln bash -- bashdir.sh noline.sh alias hook",
    ]);
  } finally {
    rmSync(made.base, { force: true, recursive: true });
  }
});

await test("the library refuses an empty listing, an unreadable tracked file, and an unknown dialect", () => {
  const made = lintRoot({ "odd.sh": "echo hi\n" });
  try {
    assert.equal(lintWith(made, { listingStatus: 128 }).status, EXIT_UNUSABLE);
    const unknown = lintWith(made, { listing: "odd.sh" });
    assert.equal(unknown.status, EXIT_UNUSABLE);
    assert.ok(unknown.err.includes("cannot tell the dialect of odd.sh"), unknown.err);
    const gone = lintWith(made, { listing: "gone.sh" });
    assert.equal(gone.status, EXIT_FAILED);
    assert.ok(gone.err.includes("cannot read gone.sh"), gone.err);
  } finally {
    rmSync(made.base, { force: true, recursive: true });
  }
});

await test("the library stops a group at the first failing tool with its status", () => {
  const made = lintRoot({ "a.sh": "#!/bin/bash\n", "b.sh": "#!/bin/sh\n" });
  try {
    assert.equal(lintWith(made, { listing: "a.sh\0b.sh", runStatus: { shellcheck: EXIT_FAILED } }).status, EXIT_FAILED);
    assert.equal(lintWith(made, { listing: "a.sh\0b.sh", runStatus: { shfmt: EXIT_FAILED } }).status, EXIT_FAILED);
    assert.equal(
      lintWith(made, { listing: "a.sh\0b.sh", runStatus: { shellcheck: EXIT_UNUSABLE } }).status,
      EXIT_UNUSABLE
    );
  } finally {
    rmSync(made.base, { force: true, recursive: true });
  }
});

await test("the library refuses a run whose environment has no PATH, since no tool can be found", () => {
  const made = lintRoot({ "a.sh": "#!/bin/bash\n" });
  try {
    /** @type {string[]} */
    const sink = [];
    const status = runShellLint({
      commands: lintCommands({}).commands,
      env: {},
      io: {
        err: (text) => sink.push(text),
        out: () => {
          // Nothing to report on standard output.
        },
      },
      root: made.root,
    });
    assert.equal(status, EXIT_UNUSABLE);
    assert.ok(sink.join("").includes("shfmt is not installed"), sink.join(""));
  } finally {
    rmSync(made.base, { force: true, recursive: true });
  }
});

await test("a bash directive names the bash group, and a group with no file is not linted", () => {
  const made = lintRoot({
    "a-directive.sh": "#!/bin/sh\n# shellcheck shell=bash\necho hi\n",
    "b-posix.sh": "#!/bin/sh\necho hi\n",
  });
  try {
    const onlyBash = lintWith(made, { listing: "a-directive.sh" });
    assert.equal(onlyBash.status, 0, onlyBash.err);
    assert.deepEqual(onlyBash.runs, [
      "shellcheck --shell=bash --severity=style --enable=all a-directive.sh",
      "shfmt -d -ln bash -- a-directive.sh",
    ]);
    const onlySh = lintWith(made, { listing: "b-posix.sh" });
    assert.equal(onlySh.status, 0, onlySh.err);
    assert.deepEqual(onlySh.runs, [
      "shellcheck --shell=sh --severity=style --enable=all b-posix.sh",
      "shfmt -d -ln posix -- b-posix.sh",
    ]);
  } finally {
    rmSync(made.base, { force: true, recursive: true });
  }
});

await test("the entry refuses with the unusable status when the pinned tools are not on PATH", () => {
  withScratch((dir) => {
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    const run = runEntryProcess("scripts/check-shell-lint.mjs", { env: hermeticEnv(dir, { PATH: bin }) });
    assert.equal(run.status, EXIT_UNUSABLE);
    assert.match(run.stderr, /shfmt is not installed/u);
  });
});
