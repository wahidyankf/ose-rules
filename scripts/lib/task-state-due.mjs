// The task-state due check: reports the state folders under local-tmp that are due for compaction. Usage, read by the
// entry scripts/task-state-due.mjs: task-state-due.mjs [--event NAME] [--throttled].
//   --event NAME  print one JSON object whose hookSpecificOutput.additionalContext carries the report for hook NAME.
//                 Without it, the report is plain lines.
//   --throttled   report each folder at most once per throttle window. The marker lives under TMPDIR, outside the
//                 repository, in a directory this user owns; without a usable marker directory nothing is reported.
// Environment overrides: TASK_STATE_LINE_LIMIT (1000), TASK_STATE_GROWTH_LINES (200), TASK_STATE_WINDOW_MINUTES
// (1440), TASK_STATE_THROTTLE_SECONDS (1800). A value that is not a whole number is ignored.
// A folder qualifies when it holds HANDOFF.md, PROGRESS.md, or progress.md and a state file in it changed within the
// window. It is due when a state file has more lines than the line limit, or when its state lines exceed the newest
// archive/<stamp>--lines-after count by the growth limit or more; that count is zero when there is no valid record.
// The check reads line counts and modification times only, never prints a file's contents, never writes inside
// local-tmp, follows no link, and always exits 0, so a hook that runs it never blocks anything.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TextDecoder } from "node:util";
import { stdio } from "./process.mjs";

const EXIT_STATUS = 0;
const DEFAULT_LINE_LIMIT = 1000;
const DEFAULT_GROWTH_LINES = 200;
const DEFAULT_WINDOW_MINUTES = 1440;
const DEFAULT_THROTTLE_SECONDS = 1800;
const WHOLE_NUMBER = /^[0-9]{1,15}$/u;
const EVENT_NAME = /^[A-Za-z]+$/u;
const BLANK_CHARACTERS = /[ \t\n\v\f\r]/gu;
const EDGE_BLANKS = /^[ \t]+|[ \t]+$/gu;
const STATE_FILES = Object.freeze(["GOAL.md", "TODO.md", "DECISIONS.md", "PROGRESS.md", "HANDOFF.md", "progress.md"]);
const HANDOFF_FILES = Object.freeze(["HANDOFF.md", "PROGRESS.md", "progress.md"]);
const COMPACTION_INSTRUCTION =
  "run task-state-compaction-execution before the next unit of work, if this session writes that folder";
const LINES_AFTER_SUFFIX = Buffer.from("--lines-after");
const NEWLINE = Number("\n".codePointAt(0));
const NEWLINE_TEXT = "\n";
const DOT = Number(".".codePointAt(0));
const FIRST_PRINTABLE = Number(" ".codePointAt(0));
const DELETE_CHAR = Number("0x7F");
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MS_PER_MINUTE = MS_PER_SECOND * SECONDS_PER_MINUTE;
const PRIVATE_DIRECTORY_MODE = Number("0o700");
const PRIVATE_FILE_MODE = Number("0o600");
const NO_RECORD = null;
const NO_KEY = "";
const DEFAULT_TMPDIR = "/tmp";

/**
 * The settings a run reads from its environment.
 * @typedef {{ growthLines: number, lineLimit: number, throttleSeconds: number, windowMinutes: number }} Settings
 */

/**
 * The reasons one folder is due, or the failure to read it.
 * @typedef {{ failed: boolean, reasons: string[] }} FolderVerdict
 */

/**
 * Reads a whole number of up to fifteen decimal digits, as a decimal (a leading zero is not octal), or the fallback.
 * @param {string | undefined} value
 * @param {number} fallback
 * @returns {number}
 */
export function wholeNumber(value, fallback) {
  return WHOLE_NUMBER.test(value ?? "") ? Number(value) : fallback;
}

/**
 * Reads the four settings from an environment.
 * @param {NodeJS.ProcessEnv} env
 * @returns {Settings}
 */
export function settingsFrom(env) {
  return {
    growthLines: wholeNumber(env.TASK_STATE_GROWTH_LINES, DEFAULT_GROWTH_LINES),
    lineLimit: wholeNumber(env.TASK_STATE_LINE_LIMIT, DEFAULT_LINE_LIMIT),
    throttleSeconds: wholeNumber(env.TASK_STATE_THROTTLE_SECONDS, DEFAULT_THROTTLE_SECONDS),
    windowMinutes: wholeNumber(env.TASK_STATE_WINDOW_MINUTES, DEFAULT_WINDOW_MINUTES),
  };
}

/**
 * Reads the options the entry passes: the event name, when given, and whether the report is throttled. A word after
 * --event is taken as the event name whatever it is, as the shell check took it.
 * @param {readonly string[]} args
 * @returns {{ event: string, throttled: boolean }}
 */
export function parseArguments(args) {
  let event = "";
  let throttled = false;
  let expectingEvent = false;
  for (const argument of args) {
    if (expectingEvent) {
      event = argument;
      expectingEvent = false;
    } else if (argument === "--throttled") {
      throttled = true;
    } else if (argument === "--event") {
      expectingEvent = true;
    }
  }
  return { event, throttled };
}

/**
 * The current effective user. The hooks run on POSIX systems; elsewhere the call is missing and the result is not a
 * user this check could own.
 * @returns {number}
 */
function currentUid() {
  return Number(process.getuid?.());
}

/**
 * The status of a path, following no link, or null when nothing is there.
 * @param {string | Buffer} target
 * @returns {import("node:fs").Stats | null}
 */
function lstatOrUndefined(target) {
  try {
    return lstatSync(target);
  } catch {
    return null;
  }
}

/**
 * Tells whether a path is a regular file that is not a link.
 * @param {string} target
 * @returns {boolean}
 */
function isRegularFile(target) {
  return lstatOrUndefined(target)?.isFile() === true;
}

/**
 * Tells whether a path is a directory that is not a link.
 * @param {string | Buffer} target
 * @returns {boolean}
 */
function isRealDirectory(target) {
  return lstatOrUndefined(target)?.isDirectory() === true;
}

/**
 * Orders names by their bytes, as the C-locale shell sort did.
 * @param {Buffer} left
 * @param {Buffer} right
 * @returns {number}
 */
function compareBytes(left, right) {
  return Buffer.compare(left, right);
}

/**
 * The number of lines an awk line count reports: one per newline, plus a final line that has no newline.
 * @param {Buffer} bytes
 * @returns {number}
 */
function lineCount(bytes) {
  const newlines = bytes.filter((byte) => byte === NEWLINE).length;
  const endsWithNewline = bytes.length === 0 || bytes.at(-1) === NEWLINE;
  return endsWithNewline ? newlines : newlines + 1;
}

/**
 * Tells whether a state file changed within the window.
 * @param {string} target
 * @param {number} windowMs
 * @param {number} nowMs
 * @returns {boolean}
 */
function isRecent(target, windowMs, nowMs) {
  return isRegularFile(target) && nowMs - statSync(target).mtimeMs < windowMs;
}

/**
 * The text of the first line of a file as bytes read it, or "" when it cannot be read.
 * @param {Buffer | string} target
 * @returns {string}
 */
function firstLineOf(target) {
  let text = "";
  try {
    text = readFileSync(target).toString("latin1");
  } catch {
    // An unreadable file has no first line.
  }
  const [firstLine = ""] = text.split(NEWLINE_TEXT, 1);
  return firstLine;
}

/**
 * The baseline of the newest lines-after record: the archive file whose name sorts last in byte order.
 * @param {string} folder
 * @returns {number | null} null when there is no valid record
 */
function lastCompactionBaseline(folder) {
  const archive = path.join(folder, "archive");
  if (!isRealDirectory(archive)) {
    return NO_RECORD;
  }
  const names = readdirSync(archive, { encoding: "buffer" })
    .filter((name) => name[0] !== DOT && name.subarray(-LINES_AFTER_SUFFIX.length).equals(LINES_AFTER_SUFFIX))
    .toSorted(compareBytes);
  let newest = NO_KEY;
  for (const name of names) {
    const target = Buffer.concat([Buffer.from(`${archive}/`), name]);
    if (lstatOrUndefined(target)?.isFile() === true) {
      newest = target.toString("latin1");
    }
  }
  if (newest === NO_KEY) {
    return NO_RECORD;
  }
  const value = firstLineOf(Buffer.from(newest, "latin1")).replaceAll(BLANK_CHARACTERS, "");
  return WHOLE_NUMBER.test(value) ? Number(value) : NO_RECORD;
}

/**
 * The reasons one folder is due. A state file that cannot be read fails the folder, and no reason is given.
 * @param {string} folder
 * @param {Settings} settings
 * @param {number} nowMs
 * @returns {FolderVerdict}
 */
export function folderVerdict(folder, settings, nowMs) {
  if (!HANDOFF_FILES.some((name) => isRegularFile(path.join(folder, name)))) {
    return { failed: false, reasons: [] };
  }
  const windowMs = settings.windowMinutes * MS_PER_MINUTE;
  if (!STATE_FILES.some((name) => isRecent(path.join(folder, name), windowMs, nowMs))) {
    return { failed: false, reasons: [] };
  }
  let total = 0;
  const over = [];
  for (const name of STATE_FILES) {
    const target = path.join(folder, name);
    if (!isRegularFile(target)) {
      continue;
    }
    let bytes;
    try {
      bytes = readFileSync(target);
    } catch {
      return { failed: true, reasons: [] };
    }
    const count = lineCount(bytes);
    total += count;
    if (count > settings.lineLimit) {
      over.push(`${name} (${count} lines)`);
    }
  }
  const reasons = [];
  if (over.length > 0) {
    reasons.push(`state file over ${settings.lineLimit} lines: ${over.join(", ")}`);
  }
  const baseline = lastCompactionBaseline(folder);
  const delta = total - (baseline ?? 0);
  if (delta >= settings.growthLines) {
    reasons.push(
      baseline === NO_RECORD
        ? `${total} state lines with no compaction on record (limit ${settings.growthLines})`
        : `${total} state lines exceed the ${baseline} recorded at the last compaction by ${delta} (limit ${settings.growthLines})`
    );
  }
  return { failed: false, reasons };
}

/**
 * The marker name for a folder: the system cksum of its path, as the shell check keyed it.
 * @param {string} folder
 * @returns {string} the key, or "" when cksum cannot run
 */
export function markerKey(folder) {
  try {
    const [key = NO_KEY] = execFileSync("cksum", [], { encoding: "utf8", input: Buffer.from(folder, "utf8") }).split(
      " "
    );
    return key;
  } catch {
    return NO_KEY;
  }
}

/**
 * Tells whether the marker directory is a real directory this user owns, creating it when it is missing.
 * @param {string} directory
 * @returns {boolean}
 */
function markerDirectoryUsable(directory) {
  if (lstatOrUndefined(directory) === null) {
    try {
      mkdirSync(directory, { mode: PRIVATE_DIRECTORY_MODE });
    } catch {
      return false;
    }
  }
  const stats = lstatOrUndefined(directory);
  return stats?.isDirectory() === true && stats.uid === currentUid();
}

/**
 * The last report time recorded in a marker, read as the shell did: the first line, trimmed, as a whole number.
 * @param {string} marker
 * @returns {number}
 */
function lastReportedAt(marker) {
  if (!isRegularFile(marker)) {
    return 0;
  }
  return wholeNumber(firstLineOf(marker).replaceAll(EDGE_BLANKS, ""), 0);
}

/**
 * Tells whether a folder may be reported now, and records the report when it may. A planted link is never followed:
 * the marker is written beside the old one and renamed over it.
 * @param {string} folder
 * @param {{ tmpdir: string, settings: Settings, nowSeconds: number }} context
 * @returns {boolean}
 */
export function throttleAllows(folder, context) {
  const directory = path.join(context.tmpdir, `task-state-due-${currentUid()}`);
  if (!markerDirectoryUsable(directory)) {
    return false;
  }
  const key = markerKey(folder);
  if (key === NO_KEY) {
    return false;
  }
  const marker = path.join(directory, key);
  const last = lastReportedAt(marker);
  const { nowSeconds, settings } = context;
  if (last <= nowSeconds && nowSeconds - last < settings.throttleSeconds) {
    return false;
  }
  const temporary = path.join(directory, `.report.${randomUUID()}`);
  try {
    writeFileSync(temporary, `${nowSeconds}\n`, { flag: "wx", mode: PRIVATE_FILE_MODE });
    renameSync(temporary, marker);
    return true;
  } catch {
    rmSync(temporary, { force: true });
    return false;
  }
}

/**
 * Lists the folder names in local-tmp as bytes, in byte order, leaving out the names a shell glob skips.
 * @param {string} localTmp
 * @returns {Buffer[]}
 */
function folderNames(localTmp) {
  return readdirSync(localTmp, { encoding: "buffer" })
    .filter((name) => name[0] !== DOT)
    .toSorted(compareBytes);
}

/**
 * Tells whether a name holds a control character, which would break the JSON report.
 * @param {Buffer} name
 * @returns {boolean}
 */
function hasControlByte(name) {
  return name.some((byte) => byte < FIRST_PRINTABLE || byte === DELETE_CHAR);
}

/**
 * Tells whether a name is valid UTF-8, so the JSON report stays valid.
 * @param {Buffer} name
 * @returns {boolean}
 */
function isValidUtf8(name) {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(name);
    return true;
  } catch {
    return false;
  }
}

/**
 * The tmp directory a throttle marker lives under: TMPDIR when it is set and not empty, else /tmp.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
function temporaryDirectory(env) {
  return env.TMPDIR === undefined || env.TMPDIR === "" ? DEFAULT_TMPDIR : env.TMPDIR;
}

/**
 * Builds the text of the run: the plain report lines, or one JSON object for a hook event. Empty when nothing is due.
 * Notes about skipped folders go to the error stream as they happen.
 * @param {{ root: string, args: readonly string[], env: NodeJS.ProcessEnv, io: typeof stdio, nowMs: number }} run
 * @returns {string}
 */
function buildReport({ root, args, env, io, nowMs }) {
  const { event, throttled } = parseArguments(args);
  if (event !== "" && !EVENT_NAME.test(event)) {
    return "";
  }
  const localTmp = path.join(root, "local-tmp");
  if (!isRealDirectory(localTmp)) {
    return "";
  }
  const settings = settingsFrom(env);
  const nowSeconds = Math.floor(nowMs / MS_PER_SECOND);
  let report = "";
  for (const name of folderNames(localTmp)) {
    if (!isRealDirectory(Buffer.concat([Buffer.from(`${localTmp}/`), name]))) {
      continue;
    }
    if (hasControlByte(name)) {
      io.err("task-state-due: skipped a folder whose name has a control character; no report for it\n");
      continue;
    }
    if (!isValidUtf8(name)) {
      io.err("task-state-due: skipped a folder whose name is not valid UTF-8; no report for it\n");
      continue;
    }
    const slug = name.toString("utf8");
    const folder = path.join(localTmp, slug);
    const verdict = folderVerdict(folder, settings, nowMs);
    if (verdict.failed) {
      io.err(`task-state-due: could not read a state file in local-tmp/${slug}; that folder is skipped\n`);
      continue;
    }
    if (verdict.reasons.length === 0) {
      continue;
    }
    const throttle = { nowSeconds, settings, tmpdir: temporaryDirectory(env) };
    if (throttled && !throttleAllows(folder, throttle)) {
      continue;
    }
    report += `compaction due for local-tmp/${slug}: ${verdict.reasons.join("; ")}; ${COMPACTION_INSTRUCTION}\n`;
  }
  if (report === "") {
    return "";
  }
  if (event !== "") {
    const hook = JSON.stringify(event);
    const context = JSON.stringify(report.slice(0, -1));
    return `{"hookSpecificOutput":{"hookEventName":${hook},"additionalContext":${context}}}\n`;
  }
  return report;
}

/**
 * Runs the check over a repository root and writes its report. It always returns 0: a failure inside the check is
 * named once on the error stream and leaves no report.
 * @param {{ root: string, args: readonly string[], env?: NodeJS.ProcessEnv, io?: typeof stdio, nowMs?: number }} options
 * @returns {number}
 */
export function runTaskStateDue({ root, args, env = process.env, io = stdio, nowMs = Date.now() }) {
  try {
    const text = buildReport({ args, env, io, nowMs, root });
    if (text !== "") {
      io.out(text);
    }
  } catch {
    io.err("task-state-due: the check failed; no report was made\n");
  }
  return EXIT_STATUS;
}
