import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, runEntry as runEntryProcess, withScratch } from "./lib/entry-run.mjs";

const repo = path.resolve(import.meta.dirname, "..");
const ENTRY = path.join(repo, "scripts/task-state-due.mjs");
const LIB = path.join(repo, "scripts/lib/task-state-due.mjs");
const PROCESS_LIB = path.join(repo, "scripts/lib/process.mjs");
const SETTINGS_ENVIRONMENT = [
  "TASK_STATE_LINE_LIMIT",
  "TASK_STATE_GROWTH_LINES",
  "TASK_STATE_WINDOW_MINUTES",
  "TASK_STATE_THROTTLE_SECONDS",
];
const COMPACTION_INSTRUCTION =
  "run task-state-compaction-execution before the next unit of work, if this session writes that folder";
const OLD_YEAR = 2020;
const OLD_STAMP = new Date(OLD_YEAR, 0, 1, 0, 0);
const STAMP = "20260101T0000Z";
const LATER_STAMP = "20260301T0000Z";
const HANDOFF_LINES = 3;
const TWO_LINES = 2;
const LIMIT_LINES = 1000;
const OVER_LINES = 1001;
const DUE_TOTAL = 1004;
const BASELINE = 900;
const SHORT_LINES = 100;
const ONE_BELOW = 99;
const HALF_LINES = 50;
const FIVE_LINES = 5;
const SIX_LINES = 6;
const NINE_LINES = 9;
const RECORD_EARLIER = 500;
const BIG_FILE = 1500;
const OUTSIDE_LINES = 5000;
const MODE_NONE = 0o000;
const MODE_READ = 0o644;
const MS_PER_SECOND = 1000;
const LEADING_ZERO_NUMBER = "0900";
const MARKER_BYTE = 255;
const ACCENT_CODE = 233;
const CONTROL_CODE = 1;
const uid = process.getuid?.() ?? 0;
const isRoot = uid === 0;
const work = mkdtempSync(path.join(os.tmpdir(), "task-state-due-test-"));
const tmp = path.join(work, "tmp");
const checkout = path.join(work, "checkout");
const localTmp = path.join(checkout, "local-tmp");
const markerDirectory = path.join(tmp, `task-state-due-${uid}`);
const entry = path.join(checkout, "scripts/task-state-due.mjs");
mkdirSync(path.join(checkout, "scripts/lib"), { recursive: true });
mkdirSync(tmp, { recursive: true });
process.on("exit", () => {
  rmSync(work, { force: true, recursive: true });
});

/**
 * A fixture path under local-tmp, as bytes, so a folder name that is not valid UTF-8 can be written.
 * @param {string | Buffer} folder
 * @param {string} [file]
 * @returns {Buffer}
 */
function inside(folder, file) {
  const base = Buffer.isBuffer(folder)
    ? Buffer.concat([Buffer.from(`${localTmp}/`), folder])
    : Buffer.from(path.join(localTmp, folder));
  return file === undefined ? base : Buffer.concat([base, Buffer.from(`/${file}`)]);
}

/** Resets the fixture's local-tmp and marker directory, and copies in the entry under test. */
function fresh() {
  copyFileSync(ENTRY, entry);
  copyFileSync(LIB, path.join(checkout, "scripts/lib/task-state-due.mjs"));
  copyFileSync(PROCESS_LIB, path.join(checkout, "scripts/lib/process.mjs"));
  rmSync(localTmp, { force: true, recursive: true });
  rmSync(tmp, { force: true, recursive: true });
  mkdirSync(localTmp, { recursive: true });
  mkdirSync(tmp, { recursive: true });
}

/**
 * Writes count numbered lines to local-tmp/folder/file.
 * @param {string | Buffer} folder
 * @param {string} file
 * @param {number} count
 */
function put(folder, file, count) {
  mkdirSync(inside(folder), { recursive: true });
  let text = "";
  for (let index = 1; index <= count; index += 1) {
    text += `line ${index}\n`;
  }
  writeFileSync(inside(folder, file), text);
}

/**
 * Writes the lines-after record archive/stamp--lines-after holding a value.
 * @param {string | Buffer} folder
 * @param {string} stamp
 * @param {string | number} value
 */
function record(folder, stamp, value) {
  mkdirSync(inside(folder, "archive"), { recursive: true });
  writeFileSync(inside(folder, `archive/${stamp}--lines-after`), `${value}\n`);
}

/**
 * Lists the regular files under a directory, following no link.
 * @param {string} directory
 * @returns {string[]}
 */
function listFiles(directory) {
  const found = [];
  for (const name of readdirSync(directory)) {
    const target = path.join(directory, name);
    const stats = lstatSync(target);
    if (stats.isDirectory()) {
      found.push(...listFiles(target));
    } else if (stats.isFile()) {
      found.push(target);
    }
  }
  return found;
}

/**
 * Moves every file in a folder to 2020, outside the window.
 * @param {string} folder
 */
function age(folder) {
  for (const file of listFiles(path.join(localTmp, folder))) {
    utimesSync(file, OLD_STAMP, OLD_STAMP);
  }
}

/**
 * Names and content digests of the whole fixture checkout, to show what a run wrote.
 * @returns {string}
 */
function snapshot() {
  /** @type {string[]} */
  const names = [];
  /** @param {string} directory */
  const walk = (directory) => {
    for (const name of readdirSync(directory).toSorted()) {
      const target = path.join(directory, name);
      const stats = lstatSync(target);
      names.push(path.relative(checkout, target));
      if (stats.isDirectory()) {
        walk(target);
      } else if (stats.isFile()) {
        names.push(createHash("sha256").update(readFileSync(target)).digest("hex"));
      }
    }
  };
  walk(checkout);
  return names.join("\n");
}

/**
 * Runs the fixture's entry from outside the checkout and keeps its result.
 * @param {string[]} args
 * @param {Record<string, string>} [overrides]
 * @returns {import("node:child_process").SpawnSyncReturns<Buffer>}
 */
function runDue(args, overrides = {}) {
  const env = { ...process.env, TMPDIR: tmp };
  for (const name of SETTINGS_ENVIRONMENT) {
    Reflect.deleteProperty(env, name);
  }
  Object.assign(env, overrides);
  return spawnSync(process.execPath, [entry, ...args], { cwd: work, env });
}

/**
 * The text of a run's standard output.
 * @param {import("node:child_process").SpawnSyncReturns<Buffer>} run
 * @returns {string}
 */
function outText(run) {
  return run.stdout.toString("utf8");
}

/**
 * The text of a run's standard error.
 * @param {import("node:child_process").SpawnSyncReturns<Buffer>} run
 * @returns {string}
 */
function errText(run) {
  return run.stderr.toString("utf8");
}

/**
 * Counts the report lines in a run's output.
 * @param {import("node:child_process").SpawnSyncReturns<Buffer>} run
 * @returns {number}
 */
function lineCount(run) {
  return outText(run).split("\n").length - 1;
}

/**
 * Asserts exit 0, no report, and nothing on stderr.
 * @param {string} name
 * @param {string[]} args
 * @param {Record<string, string>} [overrides]
 */
function expectSilent(name, args, overrides) {
  const run = runDue(args, overrides);
  assert.equal(run.status, 0, `${name}: exit ${run.status}, want 0`);
  assert.equal(run.stdout.length, 0, `${name}: printed a report, want none`);
  assert.equal(run.stderr.length, 0, `${name}: wrote to stderr`);
}

/**
 * Asserts exit 0 and one report line that names the folder, the reason, and the instruction.
 * @param {string} name
 * @param {string} slug
 * @param {string} reason
 * @param {string[]} args
 * @param {Record<string, string>} [overrides]
 */
function expectDue(name, slug, reason, args, overrides) {
  const run = runDue(args, overrides);
  const text = outText(run);
  assert.equal(run.status, 0, `${name}: exit ${run.status}, want 0`);
  assert.equal(lineCount(run), 1, `${name}: want one report line`);
  assert.ok(text.includes(`local-tmp/${slug}:`), `${name}: report does not name local-tmp/${slug}`);
  assert.ok(!text.includes("; ;"), `${name}: report has an empty reason`);
  assert.ok(text.includes(reason), `${name}: report lacks '${reason}'`);
  assert.ok(text.includes(COMPACTION_INSTRUCTION), `${name}: report lacks the instruction`);
}

/**
 * Writes the standard due folder: a handoff, an over-limit TODO, and a record that matches the total.
 * @param {string | Buffer} slug
 */
function dueFolder(slug) {
  put(slug, "HANDOFF.md", HANDOFF_LINES);
  put(slug, "TODO.md", OVER_LINES);
  record(slug, STAMP, DUE_TOTAL);
}

/**
 * Makes a file unreadable for the length of a body, and restores it after.
 * @param {string} target
 * @param {() => void} body
 */
function unreadable(target, body) {
  chmodSync(target, MODE_NONE);
  try {
    body();
  } finally {
    chmodSync(target, MODE_READ);
  }
}

await test("no local-tmp at all is silent", () => {
  fresh();
  rmSync(localTmp, { force: true, recursive: true });
  expectSilent("no local-tmp", []);
});

await test("a folder without a handoff or progress file is not a state folder, however large its state files are", () => {
  fresh();
  put("loose", "TODO.md", BIG_FILE);
  expectSilent("no handoff or progress file", []);
});

await test("a total of exactly 1000 lines is not over the limit; one more line is", () => {
  fresh();
  put("exact", "HANDOFF.md", HANDOFF_LINES);
  put("exact", "TODO.md", LIMIT_LINES);
  record("exact", STAMP, LIMIT_LINES + HANDOFF_LINES);
  expectSilent("a file of exactly 1000 lines", []);
  fresh();
  dueFolder("big");
  expectDue("a file over 1000 lines", "big", "state file over 1000 lines: TODO.md (1001 lines)", []);
});

await test("lower-case progress.md and upper-case PROGRESS.md each qualify the folder", () => {
  fresh();
  put("lower", "progress.md", TWO_LINES);
  put("lower", "TODO.md", OVER_LINES);
  record("lower", STAMP, DUE_TOTAL - 1);
  expectDue("progress.md qualifies a folder", "lower", "TODO.md (1001 lines)", []);
  fresh();
  put("upper", "PROGRESS.md", TWO_LINES);
  put("upper", "TODO.md", OVER_LINES);
  record("upper", STAMP, DUE_TOTAL - 1);
  expectDue("PROGRESS.md qualifies a folder", "upper", "TODO.md (1001 lines)", []);
});

await test("a folder whose state files are all outside the window is not due", () => {
  fresh();
  dueFolder("stale");
  age("stale");
  expectSilent("every state file outside the window", []);
});

await test("one recent state file keeps the folder in scope", () => {
  fresh();
  dueFolder("mixed");
  utimesSync(path.join(localTmp, "mixed/TODO.md"), OLD_STAMP, OLD_STAMP);
  expectDue("one recent state file keeps the folder", "mixed", "TODO.md (1001 lines)", []);
});

await test("a file that is not a state file is never counted", () => {
  fresh();
  put("notes", "HANDOFF.md", HANDOFF_LINES);
  put("notes", "notes.md", OUTSIDE_LINES);
  expectSilent("a non-state file is not counted", []);
});

await test("growth with no record: exactly 200 state lines is due, 199 is not", () => {
  fresh();
  put("g200", "HANDOFF.md", SHORT_LINES);
  put("g200", "TODO.md", SHORT_LINES);
  expectDue(
    "a total of exactly 200 with no record",
    "g200",
    "200 state lines with no compaction on record (limit 200)",
    []
  );
  fresh();
  put("g199", "HANDOFF.md", SHORT_LINES);
  put("g199", "TODO.md", ONE_BELOW);
  expectSilent("a total of 199 with no record", []);
});

await test("growth is measured from the newest lines-after record, not an older one; other archive names are ignored", () => {
  fresh();
  put("grow", "HANDOFF.md", HALF_LINES);
  put("grow", "TODO.md", LIMIT_LINES);
  record("grow", "20251201T0000Z", SHORT_LINES);
  record("grow", "20260101T0000Z", RECORD_EARLIER);
  record("grow", LATER_STAMP, BASELINE);
  writeFileSync(path.join(localTmp, "grow/archive/20270101T0000Z--ledger.tsv"), `${FIVE_LINES}\n`);
  expectSilent("the newest record is the baseline", []);
});

await test("growth of exactly 200 over the newest record is due; 199 is not", () => {
  fresh();
  put("nd", "HANDOFF.md", SHORT_LINES);
  put("nd", "PROGRESS.md", LIMIT_LINES);
  record("nd", LATER_STAMP, BASELINE);
  expectDue(
    "growth of exactly 200 over the newest record",
    "nd",
    "1100 state lines exceed the 900 recorded at the last compaction by 200 (limit 200)",
    []
  );
  fresh();
  put("nd2", "HANDOFF.md", ONE_BELOW);
  put("nd2", "PROGRESS.md", LIMIT_LINES);
  record("nd2", LATER_STAMP, BASELINE);
  expectSilent("growth of 199 over the newest record", []);
});

await test("a record that is not a whole number counts as no record", () => {
  fresh();
  put("bad", "HANDOFF.md", SHORT_LINES);
  put("bad", "TODO.md", SHORT_LINES);
  record("bad", LATER_STAMP, "many");
  expectDue("a record that is not a number", "bad", "200 state lines with no compaction on record (limit 200)", []);
});

await test("the limits come from the environment; a value that is not a whole number falls back to the default", () => {
  fresh();
  put("envl", "HANDOFF.md", HANDOFF_LINES);
  put("envl", "TODO.md", SIX_LINES);
  record("envl", STAMP, NINE_LINES);
  expectDue("the line limit from the environment", "envl", "state file over 5 lines: TODO.md (6 lines)", [], {
    TASK_STATE_LINE_LIMIT: String(FIVE_LINES),
  });
  fresh();
  put("envg", "HANDOFF.md", FIVE_LINES);
  put("envg", "TODO.md", FIVE_LINES);
  expectDue(
    "the growth limit from the environment",
    "envg",
    "10 state lines with no compaction on record (limit 10)",
    [],
    { TASK_STATE_GROWTH_LINES: "10" }
  );
  fresh();
  dueFolder("badenv");
  expectDue("a limit that is not a whole number falls back to 1000", "badenv", "state file over 1000 lines", [], {
    TASK_STATE_LINE_LIMIT: "abc",
  });
});

await test("a linked state file is neither counted nor read, and a linked folder is not a folder", () => {
  fresh();
  put("lnk", "HANDOFF.md", HANDOFF_LINES);
  const outside = path.join(work, "outside.md");
  writeFileSync(outside, Array.from({ length: OUTSIDE_LINES }, (_, index) => `outside ${index + 1}\n`).join(""));
  symlinkSync(outside, path.join(localTmp, "lnk/TODO.md"));
  expectSilent("a linked state file", []);
  fresh();
  dueFolder("real");
  symlinkSync("real", path.join(localTmp, "linked"));
  expectDue("a linked folder is not reported", "real", "TODO.md (1001 lines)", []);
});

await test("a report never carries file contents", () => {
  fresh();
  put("secret", "HANDOFF.md", HANDOFF_LINES);
  let text = "CONTENT-MARKER-7f3a\n";
  for (let index = 2; index <= OVER_LINES; index += 1) {
    text += `line ${index}\n`;
  }
  writeFileSync(path.join(localTmp, "secret/TODO.md"), text);
  record("secret", STAMP, DUE_TOTAL);
  expectDue("a report without contents", "secret", "TODO.md (1001 lines)", []);
  const run = runDue([]);
  assert.ok(!outText(run).includes("CONTENT-MARKER-7f3a"), "a report printed file contents");
  assert.ok(!errText(run).includes("CONTENT-MARKER-7f3a"), "a report printed file contents on stderr");
});

await test("a plain run writes nothing into the checkout", () => {
  fresh();
  dueFolder("w");
  const before = snapshot();
  runDue([]);
  assert.equal(snapshot(), before, "a plain run wrote into the checkout");
});

await test("JSON for a hook event carries the report as additionalContext, with quotes and backslashes escaped", () => {
  fresh();
  const slug = String.raw`q"uote\slash`;
  dueFolder(slug);
  const run = runDue(["--event", "PostToolUse"]);
  assert.equal(run.status, 0, "JSON report: exit is not 0");
  const text = outText(run);
  assert.ok(text.includes('"hookEventName":"PostToolUse"'));
  assert.ok(text.includes(JSON.stringify(`local-tmp/${slug}`).slice(1, -1)));
  fresh();
  expectSilent("JSON for a folder that is not due", ["--event", "PostToolUse"]);
});

await test("an event name that is not a plain word prints nothing", () => {
  fresh();
  dueFolder("bn");
  expectSilent("an event name with punctuation", ["--event", 'Bad"Name']);
});

await test("throttled mode reports a folder once per window, keeps the marker outside the checkout, and reports again at a zero window", () => {
  fresh();
  dueFolder("t1");
  const before = snapshot();
  expectDue("the first throttled report", "t1", "TODO.md (1001 lines)", ["--throttled"]);
  expectSilent("the same folder inside the window", ["--throttled"]);
  assert.equal(snapshot(), before, "throttled runs wrote into the checkout");
  assert.ok(existsSync(markerDirectory) && readdirSync(markerDirectory).length > 0, "the marker is not under TMPDIR");
  expectDue("a zero window reports again", "t1", "TODO.md (1001 lines)", ["--throttled"], {
    TASK_STATE_THROTTLE_SECONDS: "0",
  });
});

await test("two due folders are each reported once, and stay quiet inside the window", () => {
  fresh();
  dueFolder("ta");
  dueFolder("tb");
  const run = runDue(["--throttled"]);
  assert.equal(run.status, 0);
  assert.equal(lineCount(run), TWO_LINES, "two due folders: want one line each");
  expectSilent("two due folders inside the window", ["--throttled"]);
});

await test("a planted link where the marker directory belongs is never followed, and nothing is reported", () => {
  fresh();
  dueFolder("tl");
  rmSync(tmp, { force: true, recursive: true });
  mkdirSync(tmp, { recursive: true });
  const victim = path.join(work, "victim");
  mkdirSync(victim, { recursive: true });
  symlinkSync(victim, markerDirectory);
  const run = runDue(["--throttled"]);
  assert.equal(run.status, 0, "a planted marker directory: exit is not 0");
  assert.equal(run.stdout.length, 0, "a planted marker directory: reported anyway");
  assert.equal(readdirSync(victim).length, 0, "a planted marker directory was written through");
});

await test("a planted link where a marker file belongs is replaced, not followed", () => {
  fresh();
  dueFolder("tf");
  runDue(["--throttled"]);
  const [markerName = ""] = readdirSync(markerDirectory);
  const marker = path.join(markerDirectory, markerName);
  const victimFile = path.join(work, "victim-file");
  writeFileSync(victimFile, "keep\n");
  rmSync(marker, { force: true });
  symlinkSync(victimFile, marker);
  expectDue("a planted marker file", "tf", "TODO.md (1001 lines)", ["--throttled"], {
    TASK_STATE_THROTTLE_SECONDS: "0",
  });
  assert.equal(readFileSync(victimFile, "utf8"), "keep\n", "a planted marker file was written through");
});

await test(
  "one unreadable state file suppresses only its own folder",
  { skip: isRoot && "root reads every file" },
  () => {
    fresh();
    dueFolder("aa");
    dueFolder("bb");
    unreadable(path.join(localTmp, "bb/TODO.md"), () => {
      const run = runDue([]);
      assert.equal(run.status, 0, `an unreadable file: exit ${run.status}, want 0`);
      assert.equal(lineCount(run), 1, "an unreadable file: want the other folder reported, one line");
      assert.ok(outText(run).includes("local-tmp/aa:"), "an unreadable file: the readable folder is not reported");
      assert.ok(
        errText(run).includes("could not read a state file in local-tmp/bb"),
        "an unreadable file: no note names the folder"
      );
    });
  }
);

await test("a folder whose name holds a control character is skipped with a note, and the JSON stays valid", () => {
  fresh();
  const ctrl = `ctl${String.fromCodePoint(CONTROL_CODE)}name`;
  dueFolder(ctrl);
  dueFolder("okctl");
  const run = runDue(["--event", "PostToolUse"]);
  assert.equal(run.status, 0, "a control character in a folder name: exit is not 0");
  assert.ok(outText(run).includes("local-tmp/okctl:"), "the JSON report lacks the other folder");
  assert.ok(errText(run).includes("has a control character"), "a control character in a folder name: no note");
});

await test(
  "a failing read leaves no report, names its folder on stderr, and still exits 0",
  { skip: isRoot && "root reads every file" },
  () => {
    fresh();
    dueFolder("broken");
    unreadable(path.join(localTmp, "broken/TODO.md"), () => {
      const run = runDue([]);
      assert.equal(run.status, 0, `a failing check: exit ${run.status}, want 0`);
      assert.equal(run.stdout.length, 0, "a failing check printed a report");
      assert.ok(
        errText(run).includes("could not read a state file in local-tmp/broken"),
        "a failing read named no folder on stderr"
      );
    });
  }
);

await test("a lines-after record with a leading zero is read as decimal, not as octal", () => {
  fresh();
  put("lz", "HANDOFF.md", SHORT_LINES);
  put("lz", "TODO.md", LIMIT_LINES);
  record("lz", LATER_STAMP, LEADING_ZERO_NUMBER);
  expectDue(
    "a record with a leading zero",
    "lz",
    "1100 state lines exceed the 900 recorded at the last compaction by 200 (limit 200)",
    []
  );
});

await test("an environment limit with a leading zero is read as decimal", () => {
  fresh();
  put("lzl", "HANDOFF.md", HANDOFF_LINES);
  put("lzl", "TODO.md", SIX_LINES);
  record("lzl", STAMP, NINE_LINES);
  expectDue("a limit with a leading zero", "lzl", "state file over 5 lines: TODO.md (6 lines)", [], {
    TASK_STATE_LINE_LIMIT: "0005",
  });
});

await test("a throttle marker with a leading zero is read as decimal, so a report inside the window stays quiet", () => {
  fresh();
  dueFolder("lzt");
  expectDue("the first throttled report before a marker is rewritten", "lzt", "TODO.md (1001 lines)", ["--throttled"]);
  const now = Math.floor(Date.now() / MS_PER_SECOND);
  for (const name of readdirSync(markerDirectory)) {
    writeFileSync(path.join(markerDirectory, name), `0${now}\n`);
  }
  expectSilent("a marker with a leading zero inside the window", ["--throttled"]);
});

await test("a folder name that is not valid UTF-8 is skipped with a note, and the report stays valid", () => {
  fresh();
  const bad = Buffer.concat([Buffer.from("bad"), Buffer.from([MARKER_BYTE]), Buffer.from("name")]);
  dueFolder(bad);
  dueFolder("okutf");
  const run = runDue(["--event", "PostToolUse"]);
  assert.equal(run.status, 0, "an invalid UTF-8 name: exit is not 0");
  assert.equal(run.stdout.includes(Buffer.from([MARKER_BYTE])), false, "an invalid UTF-8 name reached the report");
  assert.ok(outText(run).includes("local-tmp/okutf:"), "the other folder is not in a valid report");
  assert.ok(errText(run).includes("is not valid UTF-8"), "an invalid UTF-8 name: no note on stderr");
});

await test("a folder name in valid UTF-8 is still reported", () => {
  fresh();
  const cafe = `caf${String.fromCodePoint(ACCENT_CODE)}`;
  dueFolder(cafe);
  expectDue("a valid UTF-8 name", cafe, "TODO.md (1001 lines)", []);
});

await test("the wiring: each harness binding runs the check on the events it supports, and the Claude PreToolUse guard is unchanged", () => {
  for (const settings of [".claude/settings.json", ".codex/hooks.json"]) {
    const text = readFileSync(path.join(repo, settings), "utf8");
    assert.ok(
      text.includes(String.raw`scripts/task-state-due.mjs\" --event SessionStart`),
      `${settings}: SessionStart`
    );
    assert.ok(
      text.includes(String.raw`scripts/task-state-due.mjs\" --event UserPromptSubmit`),
      `${settings}: UserPromptSubmit`
    );
    assert.ok(
      text.includes(String.raw`scripts/task-state-due.mjs\" --throttled --event PostToolUse`),
      `${settings}: PostToolUse`
    );
  }
  const claude = readFileSync(path.join(repo, ".claude/settings.json"), "utf8");
  assert.ok(
    claude.includes(String.raw`"command": "bash \"$CLAUDE_PROJECT_DIR/scripts/agent-policy-hook.sh\""`),
    "the Claude PreToolUse guard changed"
  );
});

await test("the entry runs the library's check and always exits 0", () => {
  fresh();
  dueFolder("entry");
  const run = runDue([]);
  assert.equal(run.status, 0, "the entry: exit is not 0");
  assert.ok(outText(run).includes("local-tmp/entry:"), "the entry: no report");
});

await test(
  "a failing entry reports the failure as a note and still exits 0",
  { skip: isRoot && "root reads every folder" },
  () => {
    fresh();
    unreadable(localTmp, () => {
      const run = runDue([]);
      assert.equal(run.status, 0, "a failing entry: exit is not 0");
      assert.ok(errText(run).includes("the check failed; no report was made"), "a failing entry: no note");
    });
  }
);

await test("a throttle that cannot write its marker stays quiet, as does a missing marker directory", () => {
  fresh();
  dueFolder("tw");
  expectSilent("a missing TMPDIR", ["--throttled"], { TMPDIR: path.join(work, "no-such-tmp") });
  fresh();
  mkdirSync(tmp, { recursive: true });
  appendFileSync(markerDirectory, "not a directory\n");
  expectSilent("a file where the marker directory belongs", ["--throttled"]);
  assert.ok(lstatSync(markerDirectory).isFile());
});

const DUE_ENTRY = "scripts/task-state-due.mjs";
const EXIT_OK = 0;

await test("the entry exits 0 whatever its arguments, and its only output is a hook report", () => {
  withScratch((dir) => {
    for (const args of [["--event", "Probe", "--throttled"], ["--bogus"]]) {
      const run = runEntryProcess(DUE_ENTRY, { args, env: hermeticEnv(dir) });
      assert.equal(run.status, EXIT_OK, run.stderr);
      assert.equal(run.stderr, "");
      if (run.stdout !== "") {
        assert.equal(typeof JSON.parse(run.stdout), "object");
      }
    }
  });
});
