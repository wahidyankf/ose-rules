import { accessSync, constants, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { captureSync, inheritSync, stdio, stripTrailingNewlines } from "./process.mjs";

const PINNED_SHELLCHECK = "0.11.0";
const PINNED_SHFMT = "3.14.1";
const EXIT_UNUSABLE = 2;
const EXIT_UNREADABLE = 1;
// A file is a shell file when its first line is a bash or sh shebang. The shebang reaches the extensionless wrappers.
const SHELL_SHEBANG = /^#!.*[ \t\r\f\v/](?:ba)?sh(?:[ \t\r\f\v]|$)/u;
const SH_SHEBANG = /^#!.*[ \t\r\f\v/]sh(?:[ \t\r\f\v]|$)/u;
const BASH_SHEBANG = /^#!.*[ \t\r\f\v/]bash(?:[ \t\r\f\v]|$)/u;
// A directive names the dialect ShellCheck reads, and it wins over the shebang.
const DIRECTIVE = /^# shellcheck shell=(?<dialect>sh|bash)[ \t\r\f\v]*$/mu;

/**
 * The commands a run uses. A test replaces them to reach the failure paths a healthy toolchain never hits.
 * @typedef {{ captureSync: typeof captureSync, inheritSync: typeof inheritSync }} Commands
 */

/** @type {Commands} */
const DEFAULT_COMMANDS = { captureSync, inheritSync };

/**
 * Tells whether a path is an executable regular file.
 * @param {string} file
 * @returns {boolean}
 */
function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Tells whether a command name resolves to an executable on PATH, as the shell's command -v does.
 * @param {string} name
 * @param {NodeJS.ProcessEnv} env
 * @returns {boolean}
 */
function hasCommand(name, env) {
  return (env.PATH ?? "").split(path.delimiter).some((dir) => isExecutable(path.join(dir === "" ? "." : dir, name)));
}

/**
 * Reads a file as text, or undefined when it cannot be read.
 * @param {string} root
 * @param {string} rel
 * @returns {string | undefined}
 */
function readOrUndefined(root, rel) {
  try {
    return readFileSync(path.join(root, rel), "utf8");
  } catch {
    // A file that cannot be read has no text; the caller reads it as missing.
  }
}

/**
 * The first line of a text, without its newline.
 * @param {string} text
 * @returns {string}
 */
function firstLine(text) {
  const newline = text.indexOf("\n");
  return newline === -1 ? text : text.slice(0, newline);
}

/**
 * The dialect a shebang line declares.
 * @param {string} line
 * @returns {"sh" | "bash" | "unknown"}
 */
function shebangDialect(line) {
  if (SH_SHEBANG.test(line)) {
    return "sh";
  }
  return BASH_SHEBANG.test(line) ? "bash" : "unknown";
}

/**
 * Tells whether a tracked path is a shell file the check lints. Fixtures are byte-identical corpora that other
 * repositories verify by digest, so they are never linted here.
 * @param {string} root
 * @param {string} file
 * @returns {boolean}
 */
function isShellFile(root, file) {
  if (file.startsWith("specs/fixtures/")) {
    return false;
  }
  if (file.endsWith(".sh")) {
    return true;
  }
  let stats;
  try {
    stats = statSync(path.join(root, file));
  } catch {
    return false;
  }
  if (!stats.isFile()) {
    return false;
  }
  return SHELL_SHEBANG.test(firstLine(readOrUndefined(root, file) ?? ""));
}

/**
 * The dialect a shell file declares: a directive first, then its shebang.
 * @param {string} root
 * @param {string} file
 * @returns {"sh" | "bash" | "unknown" | undefined} undefined when the file cannot be read
 */
function dialectOf(root, file) {
  const text = readOrUndefined(root, file);
  if (text === undefined) {
    return;
  }
  const directive = DIRECTIVE.exec(text);
  if (directive !== null) {
    return directive[1] === "bash" ? "bash" : "sh";
  }
  return shebangDialect(firstLine(text));
}

/**
 * Runs one dialect's group through ShellCheck and then shfmt, and returns the first failing status.
 * @param {Commands} commands
 * @param {NodeJS.ProcessEnv} env
 * @param {"sh" | "bash"} dialect
 * @param {string[]} group
 * @returns {number}
 */
function lintGroup(commands, env, dialect, group) {
  if (group.length === 0) {
    return 0;
  }
  const shellcheck = commands.inheritSync(
    "shellcheck",
    [`--shell=${dialect}`, "--severity=style", "--enable=all", ...group],
    { env }
  );
  if (shellcheck !== 0) {
    return shellcheck;
  }
  return commands.inheritSync("shfmt", ["-d", "-ln", dialect === "sh" ? "posix" : "bash", "--", ...group], { env });
}

/**
 * The ShellCheck version this check found on PATH: the lines that begin with the version label, joined.
 * @param {string} text
 * @returns {string}
 */
function versionOf(text) {
  return text
    .split("\n")
    .filter((line) => line.startsWith("version: "))
    .map((line) => line.slice("version: ".length))
    .join("\n");
}

/**
 * Lints and format-checks every tracked shell file with the pinned ShellCheck and shfmt. A missing or other-version
 * tool, or an empty file list, fails closed.
 * @param {{ root: string, env?: NodeJS.ProcessEnv, io?: typeof stdio, commands?: Commands }} options
 * @returns {number}
 */
export function runShellLint({ root, env = process.env, io = stdio, commands = DEFAULT_COMMANDS }) {
  if (!hasCommand("shfmt", env)) {
    io.err(`check-shell-lint.mjs: shfmt is not installed; install shfmt ${PINNED_SHFMT}\n`);
    return EXIT_UNUSABLE;
  }
  if (!hasCommand("shellcheck", env)) {
    io.err(`check-shell-lint.mjs: shellcheck is not installed; install ShellCheck ${PINNED_SHELLCHECK}\n`);
    return EXIT_UNUSABLE;
  }
  const shellcheckVersion = commands.captureSync("shellcheck", ["--version"], { env });
  io.err(shellcheckVersion.stderr);
  if (shellcheckVersion.status !== 0) {
    return shellcheckVersion.status;
  }
  const installed = versionOf(shellcheckVersion.stdout);
  if (installed !== PINNED_SHELLCHECK) {
    io.err(`check-shell-lint.mjs: ShellCheck ${PINNED_SHELLCHECK} is required, found ${installed || "none"}\n`);
    return EXIT_UNUSABLE;
  }

  // A failed listing yields no files, and the empty check after it fails closed.
  const listing = commands.captureSync("git", ["ls-files", "-z"], { cwd: root, env });
  io.err(listing.stderr);
  const listed = listing.status === 0 ? listing.stdout.split("\0") : [];
  const files = listed.filter((file) => file !== "" && isShellFile(root, file));
  if (files.length === 0) {
    io.err("check-shell-lint.mjs: no tracked shell files were found\n");
    return EXIT_UNUSABLE;
  }

  const shfmtVersion = commands.captureSync("shfmt", ["--version"], { env });
  io.err(shfmtVersion.stderr);
  if (shfmtVersion.status !== 0) {
    return shfmtVersion.status;
  }
  const installedShfmt = stripTrailingNewlines(shfmtVersion.stdout);
  if (installedShfmt !== `v${PINNED_SHFMT}`) {
    io.err(`check-shell-lint.mjs: shfmt ${PINNED_SHFMT} is required, found ${installedShfmt || "none"}\n`);
    return EXIT_UNUSABLE;
  }

  const shFiles = [];
  const bashFiles = [];
  for (const file of files) {
    const dialect = dialectOf(root, file);
    if (dialect === undefined) {
      io.err(`check-shell-lint.mjs: cannot read ${file}\n`);
      return EXIT_UNREADABLE;
    }
    if (dialect === "unknown") {
      io.err(`check-shell-lint.mjs: cannot tell the dialect of ${file}\n`);
      return EXIT_UNUSABLE;
    }
    if (dialect === "sh") {
      shFiles.push(file);
    } else {
      bashFiles.push(file);
    }
  }
  const shStatus = lintGroup(commands, env, "sh", shFiles);
  if (shStatus !== 0) {
    return shStatus;
  }
  return lintGroup(commands, env, "bash", bashFiles);
}
