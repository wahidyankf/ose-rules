import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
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
import { runFormatStaged } from "./lib/format-staged.mjs";

const root = path.resolve(import.meta.dirname, "..");
const ENTRY = "scripts/format-staged.mjs";
const EXIT_FORMATTER = 9;
const EXIT_NOT_FOUND = 127;
const ENTRY_COUNT = 2;
const MODE_EXECUTABLE = 0o755;
const FORMATTER_FLAGS = "--write --no-error-on-unmatched-pattern ";
// The formatter double logs each call and exits with the status it is given when it sees the failing path.
const FORMATTER_BODY = [
  'const fs = require("node:fs");',
  "const args = process.argv.slice(2);",
  String.raw`fs.appendFileSync(cfg.log, args.join(" ") + "\n");`,
  'process.exitCode = cfg.failOn !== "" && args.includes(cfg.failOn) ? cfg.status : 0;',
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
 * Copies the entry and its library into a directory, and writes the named files there.
 * @param {string} dir
 * @param {string[]} names
 */
function entryDir(dir, names) {
  mkdirSync(path.join(dir, "scripts"), { recursive: true });
  copyFileSync(path.join(root, ENTRY), path.join(dir, ENTRY));
  cpSync(path.join(root, "scripts/lib"), path.join(dir, "scripts/lib"), { recursive: true });
  for (const name of names) {
    writeFileSync(path.join(dir, name), "content\n");
  }
}

/**
 * Runs the formatter entry from a directory, with a formatter double on PATH unless the case omits it.
 * @param {string} dir - the directory the entry runs in
 * @param {string[]} args - the paths the gate selected
 * @param {{ failOn?: string, omitFormatter?: boolean, status?: number }} [options]
 * @returns {{ status: number | null, stderr: string, log: string }}
 */
function runFormat(dir, args, options = {}) {
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "oxfmt.log");
  mkdirSync(bin, { recursive: true });
  writeFileSync(log, "");
  if (options.omitFormatter !== true) {
    const configuration = { failOn: options.failOn ?? "", log, status: options.status ?? 0 };
    writeFileSync(
      path.join(bin, "oxfmt"),
      `#!${process.execPath}\nconst cfg = ${JSON.stringify(configuration)};\n${FORMATTER_BODY}`
    );
    chmodSync(path.join(bin, "oxfmt"), MODE_EXECUTABLE);
  }
  const run = spawnSync(process.execPath, [path.join(dir, ENTRY), ...args], {
    cwd: dir,
    encoding: "utf8",
    env: isolatedEnv({ PATH: bin }),
  });
  return { log: readFileSync(log, "utf8"), status: run.status, stderr: run.stderr };
}

/**
 * Runs a case in a fresh directory, then removes it.
 * @param {(dir: string) => void} body
 */
function withDir(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "format-staged-"));
  try {
    body(dir);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

await test("each eligible file is formatted in order, and other paths are skipped", () => {
  withDir((dir) => {
    const eligible = ["a.md", "b.json", "c.yml", "d.yaml", "e.js", "f.mjs", "g.cjs", "h.ts", "i.tsx", "j.jsx"];
    entryDir(dir, [...eligible, "k.txt", "l.sh"]);
    symlinkSync("missing-target.json", path.join(dir, "dangling.json"));
    symlinkSync("a.md", path.join(dir, "link.md"));
    const args = [...eligible, "k.txt", "l.sh", "gone.md", "dangling.json", "link.md"];
    const run = runFormat(dir, args);
    assert.equal(run.status, 0, run.stderr);
    const formatted = [...eligible, "dangling.json", "link.md"];
    assert.equal(run.log, formatted.map((file) => `${FORMATTER_FLAGS + file}\n`).join(""));
  });
});

await test("an empty list runs nothing and passes", () => {
  withDir((dir) => {
    entryDir(dir, []);
    const run = runFormat(dir, []);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.log, "");
  });
});

await test("a formatter failure stops at that file and returns its status", () => {
  withDir((dir) => {
    entryDir(dir, ["a.md", "b.md"]);
    const run = runFormat(dir, ["a.md", "b.md"], { failOn: "a.md", status: EXIT_FORMATTER });
    assert.equal(run.status, EXIT_FORMATTER);
    assert.equal(run.log, `${FORMATTER_FLAGS}a.md\n`);
  });
});

await test("a missing formatter fails closed with exit 127", () => {
  withDir((dir) => {
    entryDir(dir, ["a.md"]);
    const run = runFormat(dir, ["a.md"], { omitFormatter: true });
    assert.equal(run.status, EXIT_NOT_FOUND);
    assert.ok(run.stderr.includes("oxfmt: command not found"), run.stderr);
  });
});

await test("it runs from an index snapshot that has no node_modules", () => {
  withDir((dir) => {
    const repo = path.join(dir, "repo");
    mkdirSync(repo);
    entryDir(repo, ["a.md", "b.yaml"]);
    execFileSync(REAL_GIT, ["init", "-q", repo], { env: isolatedEnv() });
    execFileSync(REAL_GIT, ["-C", repo, "add", "-A"], { env: isolatedEnv() });
    const snapshot = path.join(dir, "snapshot");
    execFileSync(REAL_GIT, ["-C", repo, "checkout-index", "-a", "--prefix", snapshot + path.sep], {
      env: isolatedEnv(),
    });
    assert.equal(existsSync(path.join(snapshot, "node_modules")), false);
    const run = runFormat(snapshot, ["a.md", "b.yaml"]);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.log.split("\n").filter(Boolean).length, ENTRY_COUNT);
  });
});

await test("the library formats the eligible present paths in order and stops at a failure", () => {
  const base = mkdtempSync(path.join(os.tmpdir(), "format-lib-"));
  try {
    const present = ["a.md", "b.ts", "c.txt"].map((name) => {
      const file = path.join(base, name);
      writeFileSync(file, "x\n");
      return file;
    });
    /** @type {string[][]} */
    const calls = [];
    const status = runFormatStaged({
      files: [...present, path.join(base, "gone.md"), path.join(base, "d.json")],
      run: (command, args) => {
        calls.push([command, ...args]);
        return 0;
      },
    });
    assert.equal(status, 0);
    assert.deepEqual(calls, [
      ["oxfmt", "--write", "--no-error-on-unmatched-pattern", present[0]],
      ["oxfmt", "--write", "--no-error-on-unmatched-pattern", present[1]],
    ]);
    const stopped = runFormatStaged({ files: present, run: () => EXIT_FORMATTER });
    assert.equal(stopped, EXIT_FORMATTER);
  } finally {
    rmSync(base, { force: true, recursive: true });
  }
});

await test("the library lists nothing for an empty selection", () => {
  assert.equal(runFormatStaged({ files: [], run: () => EXIT_FORMATTER }), 0);
});

await test("the entry skips the paths the formatter does not own, through its own process", () => {
  withScratch((dir) => {
    const notes = path.join(dir, "notes.txt");
    writeFileSync(notes, "text\n");
    const deleted = path.join(dir, "deleted.md");
    const run = runEntryProcess("scripts/format-staged.mjs", { args: [notes, deleted], env: hermeticEnv(dir) });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout + run.stderr, "");
  });
});
