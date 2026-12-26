import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  folderVerdict,
  markerKey,
  parseArguments,
  runTaskStateDue,
  settingsFrom,
  throttleAllows,
  wholeNumber,
} from "./task-state-due.mjs";

const work = mkdtempSync(path.join(os.tmpdir(), "task-state-due-unit-"));
const isRoot = process.getuid?.() === 0;
const LINE_LIMIT = 1000;
const SHORT_LINES = 100;
const NINE_HUNDRED = 900;
const MS_PER_SECOND = 1000;
const CONTROL_TWO = 2;
const HANDOFF_LINES = 3;
const BAD_BYTE = 0xff;
const GROWTH_LINES = 200;
const WINDOW_MINUTES = 1440;
const THROTTLE_SECONDS = 1800;
const SETTINGS = {
  growthLines: GROWTH_LINES,
  lineLimit: LINE_LIMIT,
  throttleSeconds: THROTTLE_SECONDS,
  windowMinutes: WINDOW_MINUTES,
};
const NOW_MS = Date.now();
const OLD_YEAR = 2020;
const OLD_STAMP = new Date(OLD_YEAR, 0, 1);
const NINE = 9;
const FIVE = 5;
const SIX = 6;
const SEVEN = 7;
const EIGHT = 8;
const TEN = 10;
const FOUR = 4;
const LIMIT_PLUS_ONE = 1001;
const NO_UID = -1;
const MODE_NONE = 0o000;
const MODE_READ = 0o644;
const MODE_LOCKED = 0o500;
const MODE_PRIVATE = 0o700;
const ROOT_MARKER = "root reads every file";
let counter = 0;

process.on("exit", () => {
  rmSync(work, { force: true, recursive: true });
});

/**
 * A fresh repository root with a local-tmp directory.
 * @returns {string}
 */
function freshRoot() {
  counter += 1;
  const root = path.join(work, `root-${counter}`);
  mkdirSync(path.join(root, "local-tmp"), { recursive: true });
  return root;
}

/**
 * Writes count lines to a file, creating its folder.
 * @param {string} file
 * @param {number} count
 * @param {boolean} [trailingNewline]
 */
function writeLines(file, count, trailingNewline = true) {
  mkdirSync(path.dirname(file), { recursive: true });
  const body = Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");
  writeFileSync(file, trailingNewline && count > 0 ? `${body}\n` : body);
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
 * Dates a file in 2020, outside the window.
 * @param {string} file
 */
function age(file) {
  utimesSync(file, OLD_STAMP, OLD_STAMP);
}

await test("wholeNumber reads decimal whole numbers and falls back for anything else", () => {
  assert.equal(wholeNumber("0009", 1), NINE);
  assert.equal(wholeNumber(undefined, FOUR), FOUR);
  assert.equal(wholeNumber("1234567890123456", FOUR), FOUR);
});

await test("settingsFrom takes the environment values and the defaults", () => {
  assert.deepEqual(settingsFrom({}), SETTINGS);
  assert.deepEqual(
    settingsFrom({
      TASK_STATE_GROWTH_LINES: String(SIX),
      TASK_STATE_LINE_LIMIT: String(FIVE),
      TASK_STATE_THROTTLE_SECONDS: String(EIGHT),
      TASK_STATE_WINDOW_MINUTES: String(SEVEN),
    }),
    { growthLines: SIX, lineLimit: FIVE, throttleSeconds: EIGHT, windowMinutes: SEVEN }
  );
});

await test("parseArguments reads --event with its value, --throttled, and ignores anything else", () => {
  assert.deepEqual(parseArguments(["--throttled", "--event", "PostToolUse", "extra"]), {
    event: "PostToolUse",
    throttled: true,
  });
  assert.deepEqual(parseArguments(["--event"]), { event: "", throttled: false });
  assert.deepEqual(parseArguments(["--event", "--throttled"]), { event: "--throttled", throttled: false });
  assert.deepEqual(parseArguments([]), { event: "", throttled: false });
});

await test("folderVerdict is clear for a folder with no handoff file, and for one whose state files are all old", () => {
  const root = freshRoot();
  const noHandoff = path.join(root, "local-tmp/a");
  writeLines(path.join(noHandoff, "TODO.md"), LINE_LIMIT + LIMIT_PLUS_ONE - SEVEN - SIX);
  assert.deepEqual(folderVerdict(noHandoff, SETTINGS, NOW_MS), { failed: false, reasons: [] });
  const old = path.join(root, "local-tmp/b");
  writeLines(path.join(old, "HANDOFF.md"), FOUR - 1);
  writeLines(path.join(old, "TODO.md"), LIMIT_PLUS_ONE);
  age(path.join(old, "HANDOFF.md"));
  age(path.join(old, "TODO.md"));
  assert.deepEqual(folderVerdict(old, SETTINGS, NOW_MS), { failed: false, reasons: [] });
});

await test("folderVerdict counts lines, including a last line without a newline, and an empty file as no lines", () => {
  const root = freshRoot();
  const folder = path.join(root, "local-tmp/c");
  writeLines(path.join(folder, "HANDOFF.md"), FOUR - 1, false);
  writeLines(path.join(folder, "TODO.md"), 0);
  writeLines(path.join(folder, "PROGRESS.md"), LIMIT_PLUS_ONE, false);
  assert.deepEqual(folderVerdict(folder, SETTINGS, NOW_MS).reasons, [
    "state file over 1000 lines: PROGRESS.md (1001 lines)",
    "1004 state lines with no compaction on record (limit 200)",
  ]);
});

await test("folderVerdict takes its baseline from the newest lines-after record, and reads an absent or invalid one as none", () => {
  const root = freshRoot();
  const folder = path.join(root, "local-tmp/d");
  writeLines(path.join(folder, "HANDOFF.md"), SHORT_LINES);
  writeLines(path.join(folder, "TODO.md"), LINE_LIMIT);
  assert.equal(folderVerdict(folder, SETTINGS, NOW_MS).reasons.length, 1);
  mkdirSync(path.join(folder, "archive"), { recursive: true });
  writeFileSync(path.join(folder, "archive/zz"), "1\n");
  assert.equal(folderVerdict(folder, SETTINGS, NOW_MS).reasons.length, 1);
  mkdirSync(path.join(folder, "archive/20269999T0000Z--lines-after"));
  writeFileSync(path.join(folder, "archive/20260101T0000Z--lines-after"), "  900 \n");
  assert.deepEqual(folderVerdict(folder, SETTINGS, NOW_MS).reasons, [
    "1100 state lines exceed the 900 recorded at the last compaction by 200 (limit 200)",
  ]);
  writeFileSync(path.join(folder, "archive/20260301T0000Z--lines-after"), "soon\n");
  assert.deepEqual(folderVerdict(folder, SETTINGS, NOW_MS).reasons, [
    "1100 state lines with no compaction on record (limit 200)",
  ]);
  writeFileSync(path.join(folder, "archive/20260401T0000Z--lines-after"), "");
  assert.equal(
    folderVerdict(folder, SETTINGS, NOW_MS).reasons[0],
    "1100 state lines with no compaction on record (limit 200)"
  );
});

await test(
  "folderVerdict fails a folder whose state file cannot be read, and an unreadable record reads as none",
  { skip: isRoot && ROOT_MARKER },
  () => {
    const root = freshRoot();
    const folder = path.join(root, "local-tmp/e");
    writeLines(path.join(folder, "HANDOFF.md"), SHORT_LINES);
    writeLines(path.join(folder, "TODO.md"), LINE_LIMIT);
    const record = path.join(folder, "archive/20260101T0000Z--lines-after");
    writeLines(record, 0);
    writeFileSync(record, `${NINE_HUNDRED}\n`);
    chmodSync(record, MODE_NONE);
    try {
      assert.equal(
        folderVerdict(folder, SETTINGS, NOW_MS).reasons[0],
        "1100 state lines with no compaction on record (limit 200)"
      );
    } finally {
      chmodSync(record, MODE_READ);
    }
    chmodSync(path.join(folder, "TODO.md"), MODE_NONE);
    try {
      assert.deepEqual(folderVerdict(folder, SETTINGS, NOW_MS), { failed: true, reasons: [] });
    } finally {
      chmodSync(path.join(folder, "TODO.md"), MODE_READ);
    }
  }
);

await test("markerKey is the system cksum of the folder path, and an empty key when cksum cannot run", () => {
  assert.match(markerKey("/a/b"), /^[0-9]+$/u);
  const saved = process.env.PATH;
  process.env.PATH = "";
  try {
    assert.equal(markerKey("/a/b"), "");
  } finally {
    process.env.PATH = saved;
  }
});

await test(
  "throttleAllows reports a folder once, reads a damaged marker as never reported, and refuses without a usable directory",
  { skip: isRoot && "root can write any marker" },
  () => {
    const tmpdir = path.join(work, "throttle-tmp");
    mkdirSync(tmpdir, { recursive: true });
    const folder = path.join(work, "throttled-folder");
    const context = { nowSeconds: Math.floor(NOW_MS / MS_PER_SECOND), settings: SETTINGS, tmpdir };
    assert.equal(throttleAllows(folder, context), true);
    assert.equal(throttleAllows(folder, context), false);
    const directory = path.join(tmpdir, `task-state-due-${process.getuid?.() ?? NO_UID}`);
    const marker = path.join(directory, markerKey(folder));
    chmodSync(marker, MODE_NONE);
    try {
      assert.equal(throttleAllows(folder, context), true);
    } finally {
      chmodSync(marker, MODE_READ);
    }
    const linkTmp = path.join(work, "link-tmp");
    mkdirSync(linkTmp, { recursive: true });
    symlinkSync(tmpdir, path.join(linkTmp, `task-state-due-${process.getuid?.() ?? NO_UID}`));
    assert.equal(throttleAllows(folder, { ...context, tmpdir: linkTmp }), false);
    assert.equal(throttleAllows(folder, { ...context, tmpdir: path.join(work, "missing-tmp") }), false);
    const locked = path.join(work, "locked-tmp");
    const lockedDirectory = path.join(locked, `task-state-due-${process.getuid?.() ?? NO_UID}`);
    mkdirSync(lockedDirectory, { recursive: true });
    chmodSync(lockedDirectory, MODE_LOCKED);
    try {
      assert.equal(throttleAllows(folder, { ...context, tmpdir: locked }), false);
    } finally {
      chmodSync(lockedDirectory, MODE_PRIVATE);
    }
  }
);

await test("throttleAllows refuses when the folder key cannot be computed", () => {
  const tmpdir = path.join(work, "nokey-tmp");
  mkdirSync(tmpdir, { recursive: true });
  const saved = process.env.PATH;
  process.env.PATH = "";
  try {
    assert.equal(throttleAllows(path.join(work, "nokey"), { nowSeconds: 1, settings: SETTINGS, tmpdir }), false);
  } finally {
    process.env.PATH = saved;
  }
});

await test("runTaskStateDue writes nothing when local-tmp is missing or is a link, and still exits 0", () => {
  const root = freshRoot();
  rmSync(path.join(root, "local-tmp"), { recursive: true });
  const first = recorder();
  assert.equal(runTaskStateDue({ args: [], env: {}, io: first.io, nowMs: NOW_MS, root }), 0);
  assert.deepEqual([first.out, first.err], [[], []]);
  mkdirSync(path.join(root, "real-tmp"));
  symlinkSync(path.join(root, "real-tmp"), path.join(root, "local-tmp"));
  const second = recorder();
  assert.equal(runTaskStateDue({ args: [], env: {}, io: second.io, nowMs: NOW_MS, root }), 0);
  assert.deepEqual([second.out, second.err], [[], []]);
});

await test("runTaskStateDue skips a folder name with a control character or with bytes that are not UTF-8, with a note", () => {
  const root = freshRoot();
  const local = path.join(root, "local-tmp");
  const controlled = path.join(local, `x${String.fromCodePoint(CONTROL_TWO)}y`);
  writeLines(path.join(controlled, "HANDOFF.md"), HANDOFF_LINES);
  writeLines(path.join(controlled, "TODO.md"), LIMIT_PLUS_ONE);
  const invalid = Buffer.concat([Buffer.from(`${local}/bad`), Buffer.from([BAD_BYTE])]);
  mkdirSync(invalid);
  writeFileSync(Buffer.concat([invalid, Buffer.from("/HANDOFF.md")]), "a\nb\nc\n");
  writeFileSync(
    Buffer.concat([invalid, Buffer.from("/TODO.md")]),
    Array.from({ length: LIMIT_PLUS_ONE }, () => "x\n").join("")
  );
  writeFileSync(path.join(local, ".hidden"), "not a folder\n");
  writeFileSync(path.join(local, "plain-file"), "not a folder\n");
  writeLines(path.join(local, "ok/HANDOFF.md"), HANDOFF_LINES);
  writeLines(path.join(local, "ok/TODO.md"), LIMIT_PLUS_ONE);
  const seen = recorder();
  assert.equal(runTaskStateDue({ args: [], env: {}, io: seen.io, nowMs: NOW_MS, root }), 0);
  assert.equal(seen.out.length, 1);
  assert.ok(seen.out[0]?.includes("local-tmp/ok:"));
  assert.ok(seen.err.some((text) => text.includes("has a control character")));
  assert.ok(seen.err.some((text) => text.includes("is not valid UTF-8")));
});

await test("runTaskStateDue writes a JSON hook report with the folder reason, and nothing for an event name with a quote", () => {
  const root = freshRoot();
  writeLines(path.join(root, "local-tmp/j/HANDOFF.md"), HANDOFF_LINES);
  writeLines(path.join(root, "local-tmp/j/TODO.md"), LIMIT_PLUS_ONE);
  const seen = recorder();
  runTaskStateDue({ args: ["--event", "SessionStart"], env: {}, io: seen.io, nowMs: NOW_MS, root });
  const text = seen.out.join("");
  assert.ok(text.includes('"hookEventName":"SessionStart"'));
  assert.ok(text.includes("local-tmp/j:"));
  const quiet = recorder();
  runTaskStateDue({ args: ["--event", 'a"b'], env: {}, io: quiet.io, nowMs: NOW_MS, root });
  assert.deepEqual(quiet.out, []);
});

await test("runTaskStateDue throttles through the environment's TMPDIR, and falls back to /tmp when TMPDIR is empty", () => {
  const root = freshRoot();
  const tmpdir = path.join(work, "env-tmp");
  mkdirSync(tmpdir, { recursive: true });
  writeLines(path.join(root, "local-tmp/t/HANDOFF.md"), HANDOFF_LINES);
  writeLines(path.join(root, "local-tmp/t/TODO.md"), LIMIT_PLUS_ONE);
  const first = recorder();
  runTaskStateDue({ args: ["--throttled"], env: { TMPDIR: tmpdir }, io: first.io, nowMs: NOW_MS, root });
  assert.equal(first.out.length, 1);
  const second = recorder();
  runTaskStateDue({ args: ["--throttled"], env: { TMPDIR: tmpdir }, io: second.io, nowMs: NOW_MS, root });
  assert.deepEqual(second.out, []);
  const empty = recorder();
  runTaskStateDue({ args: ["--throttled"], env: { TMPDIR: "" }, io: empty.io, nowMs: NOW_MS, root: freshRoot() });
  assert.deepEqual(empty.out, []);
});

await test(
  "runTaskStateDue notes a folder it cannot read and reports only the due folders of a mixed run",
  { skip: isRoot && ROOT_MARKER },
  () => {
    const root = freshRoot();
    writeLines(path.join(root, "local-tmp/unread/HANDOFF.md"), HANDOFF_LINES);
    writeLines(path.join(root, "local-tmp/unread/TODO.md"), LIMIT_PLUS_ONE);
    writeLines(path.join(root, "local-tmp/small/HANDOFF.md"), HANDOFF_LINES);
    writeLines(path.join(root, "local-tmp/small/TODO.md"), TEN);
    writeLines(path.join(root, "local-tmp/due/HANDOFF.md"), HANDOFF_LINES);
    writeLines(path.join(root, "local-tmp/due/TODO.md"), LIMIT_PLUS_ONE);
    chmodSync(path.join(root, "local-tmp/unread/TODO.md"), MODE_NONE);
    try {
      const seen = recorder();
      assert.equal(runTaskStateDue({ args: [], env: {}, io: seen.io, nowMs: NOW_MS, root }), 0);
      assert.equal(seen.out.length, 1);
      assert.ok(seen.out[0]?.includes("local-tmp/due:"));
      assert.ok(seen.err.some((text) => text.includes("could not read a state file in local-tmp/unread")));
    } finally {
      chmodSync(path.join(root, "local-tmp/unread/TODO.md"), MODE_READ);
    }
  }
);

await test(
  "runTaskStateDue names its own failure on the error stream and still returns 0",
  { skip: isRoot && "root reads every folder" },
  () => {
    const root = freshRoot();
    chmodSync(path.join(root, "local-tmp"), MODE_NONE);
    try {
      const seen = recorder();
      assert.equal(runTaskStateDue({ args: [], env: {}, io: seen.io, nowMs: NOW_MS, root }), 0);
      assert.deepEqual(seen.out, []);
      assert.deepEqual(seen.err, ["task-state-due: the check failed; no report was made\n"]);
    } finally {
      chmodSync(path.join(root, "local-tmp"), MODE_PRIVATE);
    }
  }
);

await test("runTaskStateDue uses the process streams and environment when none are given", () => {
  assert.equal(runTaskStateDue({ args: [], root: freshRoot() }), 0);
});
