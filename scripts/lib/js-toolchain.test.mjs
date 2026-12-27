// Unit tests for the JavaScript toolchain rules in scripts/lib/js-toolchain.mjs. Each case edits a copy of this
// checkout's tracked tree, runs the rules over it, and asserts either that the edit is accepted or the rule that
// refuses it. The rows are data: a shell row replaces the workflow's only step, and a file row applies its edits.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { initRepository, isolatedGitEnv } from "./git-fixture.mjs";
import { element, runToolchainCheck } from "./js-toolchain.mjs";

const ARCHIVE_BUFFER_BYTES = 134_217_728;
const LONG_LINE_COLUMNS = 125;
const NESTED_SHELL_LEVELS = 17;
const WATCH_LEVELS = 17;
const SHA256_HEX_LENGTH = 64;
const WORKFLOW = ".github/workflows/pr-quality-gate.yml";
const root = path.resolve(import.meta.dirname, "../..");

/**
 * The text a row's marker stands for. The directive is assembled here, so this file holds no disable directive.
 * @param {string} text
 * @returns {string}
 */
function expand(text) {
  return text
    .replaceAll("@@DIRECTIVE@@", ["oxlint", "disable-next-line no-console"].join("-"))
    .replaceAll("@@LONG@@", "x".repeat(LONG_LINE_COLUMNS))
    .replaceAll("@@HEX@@", "a".repeat(SHA256_HEX_LENGTH))
    .replaceAll("@@DOLLAR@@", "$")
    .replaceAll("@@WATCH@@", "watch ".repeat(WATCH_LEVELS));
}

/**
 * @param {string} target
 * @returns {boolean} Whether a path exists as a link or as a file, so a dangling link still counts.
 */
function lstatExists(target) {
  try {
    lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * @typedef {{ base: string, env: NodeJS.ProcessEnv, files: string[] }} Repository
 */

/**
 * Runs a body over a fresh copy of this checkout's tracked tree, staged in its own index, and then removes the copy.
 * @param {(repo: Repository) => void} body
 */
function withRepository(body) {
  const base = mkdtempSync(path.join(os.tmpdir(), "toolchain-rules-"));
  try {
    const env = isolatedGitEnv({ GIT_CEILING_DIRECTORIES: path.dirname(base) });
    const files = execFileSync("git", ["ls-files", "-z"], {
      cwd: root,
      encoding: "utf8",
      env: isolatedGitEnv(),
      maxBuffer: ARCHIVE_BUFFER_BYTES,
    })
      .split("\0")
      .filter((name) => name !== "" && lstatExists(path.join(root, name)));
    for (const name of files) {
      mkdirSync(path.dirname(path.join(base, name)), { recursive: true });
      copyFileSync(path.join(root, name), path.join(base, name));
    }
    initRepository(base, { ceiling: path.dirname(base) });
    execFileSync("git", ["add", "-f", "--", ...files], { cwd: base, env, maxBuffer: ARCHIVE_BUFFER_BYTES });
    body({ base, env, files });
  } finally {
    rmSync(base, { force: true, recursive: true });
  }
}

/**
 * @param {string} base
 * @param {string} name
 * @returns {string} The file's text in the base, or empty when the base has no such file.
 */
function baseText(base, name) {
  const target = path.join(base, name);
  return existsSync(target) ? readFileSync(target, "utf8") : "";
}

/**
 * @param {{ base: string, env: NodeJS.ProcessEnv }} repo
 * @param {string[]} args
 */
function git(repo, args) {
  execFileSync("git", args, { cwd: repo.base, env: repo.env, stdio: "ignore" });
}

/**
 * @param {string} text - the file's text before the edit
 * @param {string[]} edit - the file, the operation, and its operands
 * @returns {string | null} The text after the edit, or null when the file is taken out of the index.
 */
function applyEdit(text, edit) {
  const [, operation = "", first = "", second = ""] = edit;
  if (operation === "remove") {
    return null;
  }
  if (operation === "set") {
    return expand(first);
  }
  if (operation === "append") {
    return `${text}${expand(first)}`;
  }
  const from = expand(first);
  if (!text.includes(from)) {
    throw new Error(`the case expects the text ${JSON.stringify(from)}`);
  }
  const to = expand(second);
  return operation === "replaceAll" ? text.replaceAll(from, () => to) : text.replace(from, () => to);
}

/**
 * Applies a case's edits to the repository, runs the rules over it, and then restores each file and the index.
 * @param {{ base: string, env: NodeJS.ProcessEnv, files: string[] }} repo
 * @param {string[][]} edits
 * @returns {{ exitCode: number, stderr: string, stdout: string }}
 */
function checkWith(repo, edits) {
  /** @type {Map<string, string | null>} */
  const next = new Map();
  for (const edit of edits) {
    const name = edit[0] ?? "";
    const current = next.has(name) ? (next.get(name) ?? "") : baseText(repo.base, name);
    next.set(name, applyEdit(current, edit));
  }
  /** @type {[string, string | null, string | null][]} */
  const touched = [];
  try {
    for (const [name, text] of next) {
      const target = path.join(repo.base, name);
      touched.push([name, existsSync(target) ? readFileSync(target, "utf8") : null, text]);
      if (text === null) {
        git(repo, ["rm", "--cached", "--quiet", "--ignore-unmatch", "--", name]);
      } else {
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, text);
        if (!repo.files.includes(name)) {
          git(repo, ["add", "-f", "--", name]);
        }
      }
    }
    return runToolchainCheck(repo.base, repo.env);
  } finally {
    for (const [name, original, text] of touched.toReversed()) {
      const target = path.join(repo.base, name);
      if (original === null) {
        rmSync(target, { force: true });
      } else {
        writeFileSync(target, original);
      }
      if (text === null && repo.files.includes(name)) {
        git(repo, ["add", "-f", "--", name]);
      }
      if (text !== null && !repo.files.includes(name)) {
        git(repo, ["rm", "--cached", "--quiet", "--ignore-unmatch", "--", name]);
      }
    }
  }
}

/**
 * Escapes a text so that it can sit inside a double-quoted shell string, which nests a payload inside another.
 * @param {string} text
 * @returns {string}
 */
const BACKSLASH_CODE = 92;
const QUOTE_CODE = 34;
const BACKSLASH = String.fromCodePoint(BACKSLASH_CODE);
const QUOTE = String.fromCodePoint(QUOTE_CODE);

/**
 * Escapes a text so that it can sit inside a double-quoted shell string, which nests a payload inside another.
 * @param {string} text
 * @returns {string}
 */
function doubleQuoted(text) {
  return text.replaceAll(BACKSLASH, BACKSLASH + BACKSLASH).replaceAll(QUOTE, BACKSLASH + QUOTE);
}
/**
 * @param {string} label
 * @param {string} expected - "ok", or "rule N" for the rule that refuses the edit
 * @param {{ exitCode: number, stderr: string }} result
 * @returns {string | null} What differs from the expectation, or null when it holds.
 */
function mismatch(label, expected, result) {
  if (expected === "ok") {
    return result.exitCode === 0
      ? null
      : `${label}: expected acceptance, got exit ${result.exitCode}: ${result.stderr}`;
  }
  const prefix = `${expected}:`;
  const refused = result.exitCode === 1 && result.stderr.split("\n").some((line) => line.startsWith(prefix));
  return refused ? null : `${label}: expected ${expected}, got exit ${result.exitCode}: ${result.stderr}`;
}

/**
 * @param {[string, string, string[][]][]} rows - each row's label, its expectation, and the edits it applies
 */
function runRows(rows) {
  withRepository((repo) => {
    const problems = [];
    for (const [label, expected, edits] of rows) {
      const problem = mismatch(label, expected, checkWith(repo, edits));
      if (problem !== null) {
        problems.push(problem);
      }
    }
    assert.deepEqual(problems, []);
  });
}

/**
 * A workflow whose only job runs one step: the command, written as a double-quoted YAML scalar.
 * @param {string} command
 * @returns {string}
 */
function workflowRunning(command) {
  return [
    "name: Probe",
    "on: push",
    "jobs:",
    "  probe:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    `      - run: ${JSON.stringify(command)}`,
    "",
  ].join("\n");
}

/**
 * @param {[string, string][]} commands - each command with its expectation
 * @returns {[string, string, string[][]][]}
 */
function commandRows(commands) {
  return commands.map(([expected, command]) => [command, expected, [[WORKFLOW, "set", workflowRunning(command)]]]);
}

/** @type {[string, string][]} */
const SCANNER_ROWS = [
  ["ok", "echo $'pnpm install'"],
  ["ok", "echo @@DOLLAR@@{X:-pnpm install}"],
  ["rule 4", "echo @@DOLLAR@@{X"],
  ["rule 4", "echo $'abc"],
  ["ok", "echo $"],
  ["ok", "echo $1 $# $@ $HOME_1"],
  ["rule 4", 'echo "abc'],
  ["rule 4", "echo 'abc"],
  ["ok", String.raw`echo "\$x \" \\"`],
  ["ok", ['echo "a\\\n', 'b"'].join("")],
  ["ok", ["pnpm \\\n", " install --frozen-lockfile"].join("")],
  ["ok", String.raw`echo \$HOME`],
  ["ok", "echo \\"],
  ["ok", "echo ok # pnpm install"],
  ["ok", "echo a#b"],
  ["rule 4", "pnpm install --frozen-lockfile | tee log"],
  ["rule 4", "pnpm install --frozen-lockfile |& cat"],
  ["rule 4", "pnpm install --frozen-lockfile || true"],
  ["rule 4", "pnpm install --frozen-lockfile && echo ok"],
  ["rule 4", "pnpm install --frozen-lockfile 2>&1"],
  ["rule 4", "pnpm install --frozen-lockfile > log.txt"],
  ["rule 4", "pnpm install --frozen-lockfile >| x"],
  ["rule 4", "pnpm install --frozen-lockfile &> log"],
  ["rule 4", "pnpm install --frozen-lockfile &>> log"],
  ["ok", 'cat <<< "pnpm install"'],
  ["ok", ["cat <<EOF\n", "pnpm install\n", "EOF"].join("")],
  ["rule 4", ["bash <<EOF\n", "pnpm install\n", "EOF"].join("")],
  ["rule 4", ["bash <<-EOF\n", "\tpnpm install\n", "\tEOF"].join("")],
  ["rule 4", ["bash <<'EOF'\n", "pnpm install\n", "EOF"].join("")],
  ["rule 4", ["cat <<EOF\n", "$(pnpm install)\n", "EOF"].join("")],
  ["ok", ["cat <<EOF\n", "\\$(pnpm install)\n", "EOF"].join("")],
  ["rule 4", ["cat <<EOF\n", "`pnpm install`\n", "EOF"].join("")],
  ["rule 4", ["cat <<EOF\n", "$(pnpm install\n", "EOF"].join("")],
  ["ok", ["cat <<EOF\n", "echo hi"].join("")],
  ["ok", "cat <<"],
  ["ok", "cat < input.txt"],
  ["rule 4", "cat <<<$(pnpm install)"],
  ["ok", "(( x = 1 ))"],
  ["ok", "echo $(( 2 + 3 ))"],
  ["rule 4", "(( $(pnpm install) ))"],
  ["ok", '(( "a" + 1 ))'],
  ["rule 4", "(( 'abc ))"],
  ["rule 4", '(( "abc ))'],
  ["ok", String.raw`(( a \ b ))`],
  ["ok", "(( a # b ))"],
  ["ok", "(( echo a ))"],
  ["ok", "(( x )"],
  ["ok", "(( ( 1 ) ))"],
  ["rule 4", "(pnpm install)"],
  ["rule 4", "{ pnpm install; }"],
  ["ok", "(pnpm install --frozen-lockfile)"],
  ["rule 4", "if pnpm install; then echo ok; fi"],
  ["rule 4", "VAR=1 pnpm install"],
  ["ok", "VAR=1 pnpm install --frozen-lockfile"],
  ["rule 4", String.raw`\pnpm install`],
  ["rule 4", "echo $(pnpm install"],
  ["ok", "echo $(echo)"],
  ["ok", "echo x)"],
  ["ok", "pnpm install --frozen-lockfile;;"],
  ["rule 4", "pnpm install --frozen-lockfile; pnpm install"],
  ["ok", "pnpm install --frozen-lockfile;"],
  ["rule 4", "echo a#b; pnpm install"],
  ["rule 4", "env --ignore-env pnpm install"],
  ["rule 4", "npm --unknown-flag ci"],
  ["rule 4", "npm installCi"],
  ["rule 4", "npm cleanInstall"],
  ["rule 4", "pnpm exec -r pnpm install"],
  ["rule 4", "echo `pnpm install"],
  ["ok", "echo @@DOLLAR@@{X:-@@DOLLAR@@{Y}}"],
  ["rule 4", 'echo "$(echo"'],
  ["ok", String.raw`(( "x\"y" + 1 ))`],
  ["ok", '(( "$HOME" + 1 ))'],
  ["rule 4", '(( "$(pnpm install)" + 1 ))'],
  ["rule 4", '(( "$(echo" + 1 ))'],
  ["rule 4", "(( $(echo"],
  ["ok", "(( $HOME + 1 ))"],
  ["ok", "(( x"],
  ["rule 4", 'bash -c "$CMD"'],
  ["rule 4", "@@WATCH@@pnpm install"],
  ["rule 4", ["pnpm install --frozen-lockfile\n", "echo ok"].join("")],
  ["ok", 'pnpm "-r\n" install --frozen-lockfile'],
  ["rule 4", 'pnpm "-r\n" install'],
  ["ok", "pnpm install --config.save-workspace-protocol=rolling --frozen-lockfile"],
  ["ok", "pnpm install --no-hoist --frozen-lockfile"],
  ["ok", "pnpm install --no-foo --frozen-lockfile"],
  ["ok", "pnpm it --cpu linux x64 --frozen-lockfile"],
  ["rule 4", ["((cat <<EOF\n", "pnpm install\n", "EOF\n", "))"].join("")],
  ["ok", "echo $((cat << x))"],
  ["ok", "echo `echo \\`pnpm\\``"],
  ["ok", "echo `echo \\`pnpm install\\``"],
  ["rule 4", "sh -c 'pnpm install' && true"],
  ["ok", "echo $(( 1 + 2 ))"],
  ["rule 4", "sudo VAR=1 pnpm install"],
  ["ok", "sudo"],
  ["ok", "hippo --"],
  ["ok", "hippo run --"],
  ["ok", "hippo run -- if pnpm install"],
  ["ok", "timeout -v"],
  ["ok", String.raw`echo $'a\'b'`],
  ["rule 4", "pnpm install --frozen-lockfile &"],
  ["ok", "(( 'a' + 1 ))"],
  ["rule 4", "npx -p typescript -c 'pnpm install'"],
  ["rule 4", "flock -w 5 -c 'pnpm install'"],
  ["rule 4", "flock -x -c 'pnpm install' /tmp/lock"],
  ["ok", "pnpm install --engine-strict false --frozen-lockfile"],
  ["ok", "pnpm install --cache-dir --frozen-lockfile"],
  ["rule 4", "pnpm install --cache-dir"],
  ["ok", "flock"],
  ["ok", "npx"],
  ["ok", "corepack"],
  ["ok", "pnpm exec"],
  ["ok", "pnpm dlx"],
  ["rule 4", "mise exec pnpm@9 -- pnpm install"],
  ["rule 4", "npm installTest"],
];

/** @type {[string, string][]} */
const INSTALL_ROWS = [
  ["ok", "pnpm --config.frozen-lockfile=true install"],
  ["rule 4", "pnpm --config.frozen-lockfile install"],
  ["ok", "pnpm --no-frozen-lockfile install --frozen-lockfile"],
  ["rule 4", "pnpm install --frozen-lockfile --no-frozen-lockfile"],
  ["rule 4", "pnpm install --frozen-lockfile --fix-lockfile"],
  ["ok", "pnpm install --frozen-lockfile --no-fix-lockfile"],
  ["rule 4", "pnpm install --frozen-lockfile=false"],
  ["rule 4", "pnpm install --frozen-lockfile=maybe"],
  ["ok", "pnpm install --frozen-lockfile --reporter=silent"],
  ["ok", "pnpm install --frozen-lockfile --reporter silent"],
  ["ok", "pnpm install --frozen-lockfile --store-dir /x"],
  ["ok", "pnpm install --frozen-lockfile --lockfile-dir=x"],
  ["ok", "pnpm install --frozen-lockfile --color"],
  ["ok", "pnpm install --frozen-lockfile --no-color"],
  ["ok", "pnpm install --frozen-lockfile --child-concurrency=4"],
  ["ok", "pnpm install --frozen-lockfile --child-concurrency 4"],
  ["ok", "pnpm install --frozen-lockfile --child-concurrency"],
  ["ok", "pnpm install --frozen-lockfile --minimum-release-age 1440"],
  ["ok", "pnpm install --frozen-lockfile --minimum-release-age=-1"],
  ["ok", "pnpm install --frozen-lockfile --hoist-pattern=*"],
  ["ok", "pnpm install --frozen-lockfile --node-linker=isolated"],
  ["ok", "pnpm install --frozen-lockfile --node-linker=bogus"],
  ["ok", "pnpm install --frozen-lockfile --trust-policy off"],
  ["ok", "pnpm install --frozen-lockfile --save-workspace-protocol=rolling"],
  ["ok", "pnpm install --frozen-lockfile --link-workspace-packages=deep"],
  ["ok", "pnpm install --frozen-lockfile --link-workspace-packages deep"],
  ["ok", "pnpm install --frozen-lockfile --cpu linux x64"],
  ["ok", "pnpm it --cpu linux --frozen-lockfile"],
  ["ok", "pnpm -r install --frozen-lockfile"],
  ["ok", "pnpm -C web -F app install --frozen-lockfile"],
  ["ok", "pnpm -Cweb install --frozen-lockfile"],
  ["ok", "pnpm -s install --frozen-lockfile"],
  ["ok", "pnpm --silent install --frozen-lockfile"],
  ["ok", "pnpm --help install"],
  ["ok", "pnpm -h install"],
  ["ok", "pnpm -v install"],
  ["ok", "pnpm install -h"],
  ["rule 4", "pnpm install -vh"],
  ["rule 4", "pnpm install -x"],
  ["rule 4", "pnpm install -C"],
  ["ok", "pnpm install -Cweb --frozen-lockfile"],
  ["ok", "pnpm install --frozen-lockfile --"],
  ["ok", "pnpm recursive install --frozen-lockfile"],
  ["rule 4", "pnpm multi install"],
  ["ok", "pnpm m install --frozen-lockfile"],
  ["ok", "pnpm pm install --frozen-lockfile"],
  ["ok", "pnpm with current install --frozen-lockfile"],
  ["ok", "pnpm with other install"],
  ["ok", "pnpm recursive recursive install"],
  ["ok", "pnpm install-test --frozen-lockfile"],
  ["rule 4", "pnpm it"],
  ["ok", "pnpm install-test --cpu linux --frozen-lockfile"],
  ["rule 4", "pnpm it --unknown x --frozen-lockfile"],
  ["ok", "pnpm install --frozen-lockfile --foo"],
  ["ok", "pnpm install foo --frozen-lockfile"],
  ["rule 4", "pnpm exec pnpm install"],
  ["ok", "pnpm dlx somepkg install --frozen-lockfile"],
  ["ok", "pnpm run build install --frozen-lockfile"],
  ["ok", "pnpm exec somepkg install"],
  ["ok", "pnpm --filter web install --frozen-lockfile"],
  ["rule 4", "pnpm@9 install"],
  ["rule 4", "pn install"],
  ["rule 4", "npx pnpm install"],
  ["rule 4", "npx -p pnpm pnpm install"],
  ["rule 4", "npx --package=pnpm pnpm install"],
  ["rule 4", "npx -c 'pnpm install'"],
  ["rule 4", "npx --call='pnpm install'"],
  ["rule 4", "npx -- pnpm install"],
  ["rule 4", "npx pnpm@9 install"],
  ["rule 4", "bunx pnpm install"],
  ["rule 4", "corepack --version pnpm install"],
  ["ok", "corepack enable"],
  ["rule 4", "corepack yarn install"],
  ["rule 4", "npm ci"],
  ["rule 4", "npm --prefix web ci"],
  ["rule 4", "npm install"],
  ["rule 4", "npm i"],
  ["ok", "npm test"],
  ["ok", "npm run ci"],
  ["rule 4", "npm --loglevel=silent ci"],
  ["rule 4", "npm update ci"],
  ["rule 4", "yarn"],
  ["rule 4", "yarnpkg add x"],
  ["ok", "pnpm with 9 install"],
];

/** @type {[string, string][]} */
const LAUNCHER_ROWS = [
  ["rule 4", "env -i pnpm install"],
  ["ok", "env FOO=1 pnpm install --frozen-lockfile"],
  ["rule 4", "env -u FOO pnpm install"],
  ["rule 4", "env -uFOO pnpm install"],
  ["rule 4", "env --unset=FOO pnpm install"],
  ["rule 4", "env --unset FOO pnpm install"],
  ["rule 4", "env -- pnpm install"],
  ["rule 4", "env -S 'pnpm install'"],
  ["rule 4", "env --split-string='pnpm install'"],
  ["ok", "env -Spnpm install"],
  ["ok", "env -i"],
  ["ok", "env --bogus pnpm install"],
  ["rule 4", "env --ignore-signal=INT pnpm install"],
  ["rule 4", "env -C /x pnpm install"],
  ["rule 4", "env --chdir=/x pnpm install"],
  ["rule 4", "env --default-signal pnpm install"],
  ["rule 4", "env --list-signal-handling pnpm install"],
  ["rule 4", "env -S \"bash -c 'pnpm install'\""],
  ["rule 4", "timeout 60 pnpm install"],
  ["rule 4", "timeout -s KILL 60 pnpm install"],
  ["rule 4", "timeout -k 5 60 pnpm install"],
  ["rule 4", "timeout --signal=KILL --kill-after=5 60 pnpm install"],
  ["rule 4", "timeout -v 60 pnpm install"],
  ["rule 4", "timeout --foreground 60 pnpm install"],
  ["rule 4", "timeout 1.5m pnpm install"],
  ["ok", "timeout 60"],
  ["ok", "timeout pnpm install"],
  ["rule 4", "timeout -- 60 pnpm install"],
  ["rule 4", "timeout -sKILL 60 pnpm install"],
  ["rule 4", "timeout -kKILL 60 pnpm install"],
  ["rule 4", "timeout --kill-after 5 60 pnpm install"],
  ["rule 4", "timeout --preserve-status 60 pnpm install"],
  ["rule 4", "timeout 60s pnpm install"],
  ["rule 4", "hippo run -- pnpm install"],
  ["ok", "hippo run -- pnpm install --frozen-lockfile"],
  ["rule 4", "hippo run --class ephemeral -- pnpm install"],
  ["rule 4", "hippo --cwd . run -- pnpm install"],
  ["rule 4", "hippo run --help=false -- pnpm install"],
  ["ok", "hippo run --bogus -- pnpm install"],
  ["rule 4", "hippo run -- sh -c 'pnpm install'"],
  ["ok", "hippo run --class"],
  ["rule 4", "hippo run --class=ephemeral -- pnpm install"],
  ["rule 4", "sudo -u root pnpm install"],
  ["ok", "sudo -E pnpm install --frozen-lockfile"],
  ["rule 4", "sudo -- pnpm install"],
  ["rule 4", "sudo -H pnpm install"],
  ["rule 4", "sudo --user=root pnpm install"],
  ["rule 4", "sudo -g wheel pnpm install"],
  ["ok", "sudo --bogus pnpm install"],
  ["rule 4", "sudo VAR=1 pnpm install"],
  ["rule 4", "time -p pnpm install"],
  ["rule 4", "time pnpm install"],
  ["ok", "time -x pnpm install"],
  ["rule 4", "command pnpm install"],
  ["rule 4", "command -p pnpm install"],
  ["ok", "command -v pnpm install"],
  ["rule 4", "command -pp pnpm install"],
  ["rule 4", "nice -n 5 pnpm install"],
  ["rule 4", "nice -n5 pnpm install"],
  ["rule 4", "nice --adjustment 5 pnpm install"],
  ["rule 4", "nice -- pnpm install"],
  ["ok", "nice"],
  ["rule 4", "nohup pnpm install"],
  ["rule 4", "setsid pnpm install"],
  ["rule 4", "ionice -c 3 pnpm install"],
  ["rule 4", "ionice -p 1 pnpm install"],
  ["rule 4", "xargs -n 1 pnpm install"],
  ["rule 4", "xargs -I {} pnpm install"],
  ["rule 4", "exec -a name pnpm install"],
  ["rule 4", "stdbuf -oL pnpm install"],
  ["rule 4", "stdbuf -o L pnpm install"],
  ["rule 4", "doas -u root pnpm install"],
  ["rule 4", "doas -C file pnpm install"],
  ["rule 4", "flock /tmp/lock pnpm install"],
  ["rule 4", "flock -c 'pnpm install' /tmp/lock"],
  ["rule 4", "flock -w 5 /tmp/lock pnpm install"],
  ["rule 4", "flock -E 3 /tmp/lock pnpm install"],
  ["rule 4", "flock --timeout 5 /tmp/lock pnpm install"],
  ["rule 4", "flock --command 'pnpm install' /tmp/lock"],
  ["rule 4", "flock -- /tmp/lock pnpm install"],
  ["ok", "flock /tmp/lock"],
  ["rule 4", "flock -x /tmp/lock pnpm install"],
  ["rule 4", "flock -n /tmp/lock pnpm install"],
  ["rule 4", "mise exec -- pnpm install"],
  ["rule 4", "mise x -- pnpm install"],
  ["rule 4", "mise -C web exec -- pnpm install"],
  ["rule 4", "bash -c 'pnpm install'"],
  ["rule 4", "bash -lc 'pnpm install'"],
  ["rule 4", "sh -e -c 'pnpm install'"],
  ["rule 4", "bash --norc -c 'pnpm install'"],
  ["rule 4", "bash -o pipefail -c 'pnpm install'"],
  ["rule 4", "bash -O extglob -c 'pnpm install'"],
  ["rule 4", "bash --rcfile x -c 'pnpm install'"],
  ["ok", "bash --version"],
  ["ok", "bash --help"],
  ["rule 4", "bash -n -c 'pnpm install'"],
  ["ok", "bash -n script.sh"],
  ["rule 4", "bash -s"],
  ["rule 4", "echo x | bash"],
  ["ok", "bash script.sh"],
  ["rule 4", "bash -"],
  ["rule 4", "bash /dev/stdin"],
  ["rule 4", "bash --"],
  ["ok", "bash -c"],
  ["ok", "bash -- script.sh"],
  ["rule 4", "bash --unknown-long -c 'pnpm install'"],
  ["ok", "bash --version -c 'pnpm install'"],
  ["rule 4", "bash +O extglob -c 'pnpm install'"],
  ["rule 4", "zsh -c 'pnpm install'"],
  ["rule 4", "eval 'pnpm install'"],
  ["rule 4", 'eval "pnpm" "install"'],
  ["ok", "eval"],
  ["rule 4", "mise exec --command 'pnpm install'"],
  ["rule 4", "mise x -c 'pnpm install'"],
  ["rule 4", "mise exec --command='pnpm install'"],
  ["rule 4", "mise exec -- sh -c 'pnpm install'"],
  ["ok", "mise bogus -c 'pnpm install'"],
  ["rule 4", "mise --bogus exec -c 'pnpm install'"],
  ["rule 4", "watch pnpm install"],
  ["rule 4", "watch -n 5 pnpm install"],
  ["rule 4", "watch -n5 pnpm install"],
  ["rule 4", "watch --interval 5 pnpm install"],
  ["rule 4", "watch -- pnpm install"],
  ["ok", "watch"],
  ["ok", "watch -n 5"],
  ["rule 4", "watch --no-title pnpm install"],
  ["ok", "env -S pnpm install"],
  ["rule 4", "npx --yes -c 'pnpm install'"],
];

/** @type {[string, string, string[][]][]} */
const PROVISIONING_ROWS = [
  [
    "mise install node after retirement ok",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise install node\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "setup without retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "setup at end of one job",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "  b:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "retirement with if",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          "        if: always()\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "retirement with continue-on-error",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          "        continue-on-error: true\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "retirement with working-directory",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          "        working-directory: web\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "retirement with shell sh",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          "        shell: sh\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "retirement with a trailing command",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)" || true\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "retirement with a leading comment line",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: "# note\\npython3 -I -B scripts/retire-ci-node-npm.py \\"$(command -v mise)\\""\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "install before retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
        ].join(""),
      ],
    ],
  ],
  [
    "unfrozen install after retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "frozen install two steps after retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: echo ready\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "install with working-directory",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - working-directory: web\n",
          "        run: pnpm install --frozen-lockfile\n",
        ].join(""),
      ],
    ],
  ],
  [
    "install with continue-on-error",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - continue-on-error: true\n",
          "        run: pnpm install --frozen-lockfile\n",
        ].join(""),
      ],
    ],
  ],
  [
    "install with if always",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - if: always()\n",
          "        run: pnpm install --frozen-lockfile\n",
        ].join(""),
      ],
    ],
  ],
  [
    "install with shell sh",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - shell: sh\n",
          "        run: pnpm install --frozen-lockfile\n",
        ].join(""),
      ],
    ],
  ],
  [
    "provisioning as the last step",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
        ].join(""),
      ],
    ],
  ],
  [
    "frozen install after dlx after retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm dlx somepkg install --frozen-lockfile\n",
        ].join(""),
      ],
    ],
  ],
  [
    "bash -c frozen install after retirement",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: bash -c 'pnpm install --frozen-lockfile'\n",
        ].join(""),
      ],
    ],
  ],
  [
    "dynamic word before frozen install after retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: $X pnpm install --frozen-lockfile\n",
        ].join(""),
      ],
    ],
  ],
  [
    "assignment before frozen install after retirement",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: A=1 pnpm install --frozen-lockfile\n",
        ].join(""),
      ],
    ],
  ],
  [
    "exec after retirement",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
          "      - run: mise exec -- pnpm run test\n",
        ].join(""),
      ],
    ],
  ],
  [
    "exec before retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - run: mise exec -- pnpm run test\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "bootstrap after retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
          "      - run: mise bootstrap\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise install pnpm without retirement",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise install pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise install quietly pnpm",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise install -q pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise install yes pnpm",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise install --yes pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise install bare without retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise install\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise install with a flag value",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise install --jobs 4\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise install with a variable tool",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          '      - run: mise install "$TOOLS"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise install dry run node",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise install --dry-run node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise upgrade dry run",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise upgrade -n\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise upgrade bump pnpm",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise upgrade --bump pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise upgrade bare",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise upgrade\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise use global node",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise use --global node@24\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise use pinned pnpm",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise use pnpm@9\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise use nodejs",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise use nodejs@24\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise global flag before install",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise -y install node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise log level before install node",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise --log-level debug install node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise log level before install pnpm",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise --log-level debug install pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise output option before install node",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise --output json install node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise unknown option before install",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise --unknown-option value install pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise working-directory option before install node",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise -C web install node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise attached working-directory before install node",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise -Cweb install node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise repeated quiet flags before install node",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise -vv install node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise cd option before install node",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise --cd web install node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise x with tools and no separator",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise x node pnpm install\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise exec without retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise exec -- pnpm install\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise exec command flag without retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise exec --command 'pnpm install'\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise run task named install",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise run install\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise bootstrap bare without retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise bootstrap\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise bs node without retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise bs node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise install-into with a path",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
          "      - run: mise install-into node@22 /opt/node\n",
        ].join(""),
      ],
    ],
  ],
  [
    "bare mise",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise version",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise --version\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise unknown global option alone",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise --bogus\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise unknown subcommand",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise bogus\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "setup-node without retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: actions/setup-node@v4\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "setup-node with uppercase reference",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: ACTIONS/SETUP-NODE@v4\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "setup-node with retirement",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: actions/setup-node@v4\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action with pnpm only",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          "          install_args: pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action with an empty install_args",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          '          install_args: ""\n',
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action with only flags",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          "          install_args: --yes -y --verbose --jobs=2\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action with a flag and its value",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          "          install_args: --jobs 2\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action with an expression",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          "          install_args: '@@DOLLAR@@{{ matrix.tools }}'\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action naming nodejs",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          "          install_args: nodejs pnpm\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action naming core node",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          "          install_args: core:node\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action with a pinned pnpm",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          "          install_args: pnpm@9\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action with a namespaced tool",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          "          install_args: npm:foo\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise action with a non-string install_args",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@1234\n",
          "        with:\n",
          "          install_args: 5\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
  [
    "sudo as the install after retirement",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0\n",
          "        with:\n",
          "          install_args: node pnpm\n",
          "      - name: Retire bundled npm from managed Node\n",
          '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"\n',
          "      - run: sudo\n",
        ].join(""),
      ],
    ],
  ],
  [
    "mise exec with a tool before the separator",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: Test\n",
          "on: push\n",
          "jobs:\n",
          "  test:\n",
          "    runs-on: ubuntu-latest\n",
          "    steps:\n",
          "      - run: mise exec pnpm@9 -- pnpm run test\n",
          "      - run: pnpm install --frozen-lockfile --ignore-scripts\n",
        ].join(""),
      ],
    ],
  ],
];

/** @type {[string, string, string[][]][]} */
const PACKAGE_ROWS = [
  [
    "packageManager npm",
    "rule 1",
    [["package.json", "replace", '"packageManager": "pnpm@12.29.0"', '"packageManager": "npm@10.0.0"']],
  ],
  ["packageManager missing", "rule 1", [["package.json", "replace", '"packageManager": "pnpm@12.29.0",', ""]]],
  [
    "packageManager pnpm ranged",
    "rule 1",
    [["package.json", "replace", '"packageManager": "pnpm@12.29.0"', '"packageManager": "pnpm@^12.29.0"']],
  ],
  ["pnpm-lock untracked", "rule 2", [["pnpm-lock.yaml", "remove"]]],
  ["package-lock tracked", "rule 2", [["package-lock.json", "set", ["{}\n"].join("")]]],
  ["yarn.lock tracked", "rule 2", [["yarn.lock", "set", ["# yarn\n"].join("")]]],
  [
    "minimumReleaseAge lowered",
    "rule 3",
    [["pnpm-workspace.yaml", "replace", "minimumReleaseAge: 10080", "minimumReleaseAge: 1440"]],
  ],
  ["pnpm-workspace untracked", "rule 3", [["pnpm-workspace.yaml", "remove"]]],
  [
    "volta field",
    "rule 6",
    [["package.json", "replace", '"private": true,', ['"private": true,\n', '  "volta": {},'].join("")]],
  ],
  ["nvmrc tracked", "rule 6", [[".nvmrc", "set", ["24\n"].join("")]]],
  ["node-version tracked", "rule 6", [[".node-version", "set", ["24\n"].join("")]]],
  ["lint without type-aware", "rule 7", [["package.json", "replace", " --type-aware", ""]]],
  ["lint without deny-warnings", "rule 7", [["package.json", "replace", " --deny-warnings", ""]]],
  ["lint script renamed", "rule 7", [["package.json", "replace", '"lint": "', '"lint-x": "']]],
  [
    "prettier devDependency",
    "rule 9",
    [
      [
        "package.json",
        "replace",
        '"devDependencies": {',
        ['"devDependencies": {\n', '    "prettier": "3.0.0",'].join(""),
      ],
    ],
  ],
  [
    "biome devDependency",
    "rule 9",
    [
      [
        "package.json",
        "replace",
        '"devDependencies": {',
        ['"devDependencies": {\n', '    "@biomejs/biome": "2.0.0",'].join(""),
      ],
    ],
  ],
  ["typescript ranged", "rule 15", [["package.json", "replace", '"typescript": "7.0.2"', '"typescript": "^7.0.2"']]],
  [
    "dependencies ranged",
    "rule 1",
    [
      [
        "package.json",
        "replace",
        '"devDependencies": {',
        ['"dependencies": {\n', '    "left-pad": "^1.0.0"\n', "  },\n", '  "devDependencies": {'].join(""),
      ],
    ],
  ],
  [
    "optionalDependencies ranged",
    "rule 1",
    [
      [
        "package.json",
        "replace",
        '"devDependencies": {',
        ['"optionalDependencies": {\n', '    "left-pad": "~1.0.0"\n', "  },\n", '  "devDependencies": {'].join(""),
      ],
    ],
  ],
  [
    "peerDependencies non-string",
    "rule 1",
    [
      [
        "package.json",
        "replace",
        '"devDependencies": {',
        ['"peerDependencies": {\n', '    "left-pad": 1\n', "  },\n", '  "devDependencies": {'].join(""),
      ],
    ],
  ],
  ["engines node ranged", "rule 1", [["package.json", "replace", '"node": "24.24.0"', '"node": "^24.0.0"']]],
  [
    "overrides ranged",
    "rule 1",
    [["pnpm-workspace.yaml", "replace", ["overrides:\n"].join(""), ["overrides:\n", "  left-pad: ^1.0.0\n"].join("")]],
  ],
  [
    "overrides quoted ranged",
    "rule 1",
    [
      [
        "pnpm-workspace.yaml",
        "replace",
        ["overrides:\n"].join(""),
        ["overrides:\n", "  \"left-pad\": '^1.0.0'\n"].join(""),
      ],
    ],
  ],
  [
    "overrides exact",
    "ok",
    [["pnpm-workspace.yaml", "replace", ["overrides:\n"].join(""), ["overrides:\n", "  left-pad: 1.0.0\n"].join("")]],
  ],
  [
    "overrides then top-level key",
    "ok",
    [
      ["pnpm-workspace.yaml", "replace", ["overrides:\n"].join(""), ["overrides:\n", "  left-pad: 1.0.0\n"].join("")],
      ["pnpm-workspace.yaml", "append", ["extra: 1\n", "  zz: ^9.0.0\n"].join("")],
    ],
  ],
  ["prettierrc tracked", "rule 9", [[".prettierrc.json", "set", ["{}\n"].join("")]]],
  ["eslint config tracked", "rule 9", [["eslint.config.mjs", "set", ["export default [];\n"].join("")]]],
  ["biome.json tracked", "rule 9", [["biome.json", "set", ["{}\n"].join("")]]],
  ["mise untracked", "rule 6", [[".mise.toml", "remove"]]],
  ["mise node unpinned", "rule 6", [[".mise.toml", "replace", 'node = "24.24.0"', 'node = "^24"']]],
  ["mise pnpm mismatch", "rule 6", [[".mise.toml", "replace", 'pnpm = "12.29.0"', 'pnpm = "12.0.0"']]],
  ["mise pnpm missing", "rule 6", [[".mise.toml", "replace", 'pnpm = "12.29.0"', ""]]],
  ["mise line past 120 columns", "rule 6", [[".mise.toml", "append", ["# @@LONG@@\n"].join("")]]],
  ["tsconfig untracked", "rule 15", [["tsconfig.json", "remove"]]],
  ["strict false", "rule 15", [["tsconfig.json", "replace", '"strict": true', '"strict": false']]],
  ["checkJs false", "rule 15", [["tsconfig.json", "replace", '"checkJs": true', '"checkJs": false']]],
  [
    "noUncheckedIndexedAccess missing",
    "rule 15",
    [["tsconfig.json", "replace", '"noUncheckedIndexedAccess": true', '"x": true']],
  ],
  ["no js-typecheck gate", "rule 15", [["repo-config.yml", "replaceAll", "id: js-typecheck", "id: js-type"]]],
];

/** @type {[string, string, string[][]][]} */
const OXLINT_ROWS = [
  ["oxlintrc untracked", "rule 7", [[".oxlintrc.json", "remove"]]],
  ["correctness warn", "rule 7", [[".oxlintrc.json", "replace", '"correctness": "error"', '"correctness": "warn"']]],
  [
    "unknown class heading",
    "rule 13",
    [
      [
        ".oxlintrc.json",
        "replace",
        ['  "rules": {\n'].join(""),
        ['  "rules": {\n', "    // (f) an unknown class.\n", '    "no-debugger": "error",\n'].join(""),
      ],
    ],
  ],
  [
    "off rule with no heading",
    "rule 13",
    [
      [
        ".oxlintrc.json",
        "replace",
        ['  "rules": {\n'].join(""),
        ['  "rules": {\n', '    "no-debugger": "off",\n'].join(""),
      ],
    ],
  ],
  [
    "class (c) rule outside an override",
    "rule 13",
    [
      [
        ".oxlintrc.json",
        "replace",
        ['  "rules": {\n'].join(""),
        [
          '  "rules": {\n',
          "    // (c) a placeholder class.\n",
          "    // A placeholder reason.\n",
          '    "no-debugger": "off",\n',
        ].join(""),
      ],
    ],
  ],
  [
    "off rule whose reason is a label",
    "rule 13",
    [
      [
        ".oxlintrc.json",
        "replace",
        ['  "rules": {\n'].join(""),
        ['  "rules": {\n', "    // (b) a bans reason.\n", '    "no-debugger": "off",\n'].join(""),
      ],
    ],
  ],
  [
    "off rule whose reason runs two lines",
    "rule 13",
    [
      [
        ".oxlintrc.json",
        "replace",
        ['  "rules": {\n'].join(""),
        [
          '  "rules": {\n',
          "    // (b) a heading.\n",
          "    // first line of reason\n",
          "    // second line of reason\n",
          '    "no-debugger": "off",\n',
        ].join(""),
      ],
    ],
  ],
  [
    "off rule with a one-line reason",
    "ok",
    [
      [
        ".oxlintrc.json",
        "replace",
        ['  "rules": {\n'].join(""),
        ['  "rules": {\n', "    // (b) a heading.\n", "    // one reason line\n", '    "no-debugger": "off",\n'].join(
          ""
        ),
      ],
    ],
  ],
  [
    "off rule written as an array",
    "ok",
    [
      [
        ".oxlintrc.json",
        "replace",
        ['  "rules": {\n'].join(""),
        [
          '  "rules": {\n',
          "    // (b) a heading.\n",
          "    // one reason line\n",
          '    "no-debugger": ["off", {}],\n',
        ].join(""),
      ],
    ],
  ],
  ["bulk suppression file", "rule 8", [["oxlint-suppressions.json", "set", ["{}\n"].join("")]]],
  ["eslint baseline file", "rule 8", [["eslint.baseline.json", "set", ["{}\n"].join("")]]],
  ["suppression file in a subdirectory", "rule 8", [["tools/oxlint-baseline.json", "set", ["{}\n"].join("")]]],
  ["directive without a reason", "rule 8", [["scripts/lib/process.mjs", "append", ["// @@DIRECTIVE@@\n"].join("")]]],
  [
    "directive with a reason",
    "ok",
    [["scripts/lib/process.mjs", "append", ["// @@DIRECTIVE@@ -- a reason\n"].join("")]],
  ],
  ["directive in a markdown file", "ok", [["README.md", "append", ["\n", "// @@DIRECTIVE@@\n"].join("")]]],
  [
    "off rule under an unnamed label",
    "rule 13",
    [
      [
        ".oxlintrc.json",
        "replace",
        ['  "rules": {\n'].join(""),
        ['  "rules": {\n', "    // (f) an unknown class.\n", '    "no-debugger": "off",\n'].join(""),
      ],
    ],
  ],
  [
    "off rule after a blank line",
    "rule 13",
    [
      [
        ".oxlintrc.json",
        "replace",
        ['  "rules": {\n'].join(""),
        ['  "rules": {\n', "    // (b) a heading.\n", "\n", '    "no-debugger": "off",\n'].join(""),
      ],
    ],
  ],
  [
    "off rule at the top of a config with no heading",
    "rule 13",
    [[".oxlintrc.json", "set", ["{\n", '  "rules": {\n', '    "no-debugger": "off"\n', "  }\n", "}\n"].join("")]],
  ],
];

/** @type {[string, string, string[][]][]} */
const WORKFLOW_ROWS = [
  ["workflow invalid YAML", "rule 4", [[".github/workflows/pr-quality-gate.yml", "set", ["name: [\n"].join("")]]],
  ["workflow not a mapping", "rule 4", [[".github/workflows/pr-quality-gate.yml", "set", ["- a\n", "- b\n"].join("")]]],
  [
    "workflow without a jobs mapping",
    "rule 4",
    [[".github/workflows/pr-quality-gate.yml", "set", ["name: x\n", "on: push\n"].join("")]],
  ],
  [
    "job that is not a mapping",
    "rule 4",
    [[".github/workflows/pr-quality-gate.yml", "set", ["name: x\n", "on: push\n", "jobs:\n", "  a: 1\n"].join("")]],
  ],
  [
    "steps that are not a list",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        ["name: x\n", "on: push\n", "jobs:\n", "  a:\n", "    runs-on: x\n", "    steps: go\n"].join(""),
      ],
    ],
  ],
  [
    "a step that is not a mapping",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        ["name: x\n", "on: push\n", "jobs:\n", "  a:\n", "    runs-on: x\n", "    steps:\n", "      - go\n"].join(""),
      ],
    ],
  ],
  [
    "a merge key that names a scalar",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        ["name: x\n", "on: push\n", "jobs:\n", "  a:\n", "    <<: 1\n", "    runs-on: x\n"].join(""),
      ],
    ],
  ],
  [
    "a merge key that names a mapping",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "base: &b\n",
          "  runs-on: x\n",
          "jobs:\n",
          "  a:\n",
          "    <<: *b\n",
          "    steps: []\n",
        ].join(""),
      ],
    ],
  ],
  [
    "a merge key that names a list",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "base: &b\n",
          "  runs-on: x\n",
          "other: &o\n",
          "  runs-on: y\n",
          "jobs:\n",
          "  a:\n",
          "    <<: [*b, *o]\n",
          "    steps: []\n",
        ].join(""),
      ],
    ],
  ],
  [
    "an alias that refers to itself",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        ["name: x\n", "on: push\n", "jobs: &j\n", "  a:\n", "    <<: *j\n"].join(""),
      ],
    ],
  ],
  [
    "node-version in a job's with",
    "rule 6",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    with:\n",
          "      node-version: 24\n",
        ].join(""),
      ],
    ],
  ],
  [
    "node-version in a step's with",
    "rule 6",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    steps:\n",
          "      - uses: x/y@v1\n",
          "        with:\n",
          "          node-version: 24\n",
        ].join(""),
      ],
    ],
  ],
  [
    "workflow defaults move a provisioning job",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "defaults:\n",
          "  run:\n",
          "    shell: sh\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    steps:\n",
          "      - uses: actions/setup-node@v4\n",
        ].join(""),
      ],
    ],
  ],
  [
    "job defaults move a provisioning job",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    defaults:\n",
          "      run:\n",
          "        working-directory: web\n",
          "    steps:\n",
          "      - uses: actions/setup-node@v4\n",
        ].join(""),
      ],
    ],
  ],
  [
    "defaults that are not a mapping",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    defaults: 1\n",
          "    steps:\n",
          "      - run: echo ok\n",
        ].join(""),
      ],
    ],
  ],
  [
    "job defaults that keep bash",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    defaults:\n",
          "      run:\n",
          "        shell: bash\n",
          "    steps:\n",
          "      - run: echo ok\n",
        ].join(""),
      ],
    ],
  ],
  ["composite action with no runs", "rule 4", [[".github/actions/x/action.yml", "set", ["name: x\n"].join("")]]],
  ["composite action that does not parse", "rule 4", [[".github/actions/x/action.yml", "set", ["name: [\n"].join("")]]],
  ["composite action that is not a mapping", "rule 4", [[".github/actions/x/action.yml", "set", ["- a\n"].join("")]]],
  [
    "composite action with a run step",
    "ok",
    [
      [
        ".github/actions/x/action.yml",
        "set",
        ["name: x\n", "runs:\n", "  using: composite\n", "  steps:\n", "    - run: echo ok\n"].join(""),
      ],
    ],
  ],
  [
    "composite action that provisions Node.js",
    "rule 4",
    [
      [
        ".github/actions/x/action.yml",
        "set",
        ["name: x\n", "runs:\n", "  using: composite\n", "  steps:\n", "    - uses: actions/setup-node@v4\n"].join(""),
      ],
    ],
  ],
  [
    "local action with no runs",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    steps:\n",
          "      - uses: ./tools/act\n",
        ].join(""),
      ],
      ["tools/act/action.yml", "set", ["name: x\n"].join("")],
    ],
  ],
  [
    "local action named by a trailing slash",
    "rule 4",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    steps:\n",
          "      - uses: ./tools/act/\n",
        ].join(""),
      ],
      ["tools/act/action.yml", "set", ["name: x\n"].join("")],
    ],
  ],
  [
    "local action path that names a YAML file",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    steps:\n",
          "      - uses: ./tools/act.yml\n",
        ].join(""),
      ],
      ["tools/act.yml", "set", ["name: x\n"].join("")],
    ],
  ],
  [
    "local action that is missing",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    steps:\n",
          "      - uses: ./tools/none\n",
        ].join(""),
      ],
    ],
  ],
  [
    "local action that does not parse",
    "ok",
    [
      [
        ".github/workflows/pr-quality-gate.yml",
        "set",
        [
          "name: x\n",
          "on: push\n",
          "jobs:\n",
          "  a:\n",
          "    runs-on: x\n",
          "    steps:\n",
          "      - uses: ./tools/bad\n",
        ].join(""),
      ],
      ["tools/bad/action.yml", "set", ["name: [\n"].join("")],
    ],
  ],
  ["unreferenced action that does not parse", "ok", [["tools/other/action.yml", "set", ["name: [\n"].join("")]]],
  [
    "unreferenced action with a merge key",
    "ok",
    [["tools/other/action.yml", "set", ["a: &x\n", "  <<: 1\n"].join("")]],
  ],
  ["unreferenced action that is not a mapping", "ok", [["tools/other/action.yml", "set", ["- a\n"].join("")]]],
  [
    "composite action that uses a local action with no runs",
    "rule 4",
    [
      [
        ".github/actions/x/action.yml",
        "set",
        ["name: x\n", "runs:\n", "  using: composite\n", "  steps:\n", "    - uses: ./tools/y\n"].join(""),
      ],
      ["tools/y/action.yml", "set", ["name: y\n"].join("")],
    ],
  ],
  ["unreferenced action without runs", "ok", [["tools/other/action.yml", "set", ["name: x\n"].join("")]]],
];

/** @type {[string, string, string[][]][]} */
const DOCKERFILE_ROWS = [
  ["Dockerfile on the pinned alpine image", "ok", [["Dockerfile", "set", ["FROM node:24.24.0-alpine\n"].join("")]]],
  ["Dockerfile on a minor tag", "rule 14", [["Dockerfile", "set", ["FROM node:24\n"].join("")]]],
  ["Dockerfile with a valid digest", "ok", [["Dockerfile", "set", ["FROM node:24.24.0@sha256:@@HEX@@\n"].join("")]]],
  ["Dockerfile with a short digest", "rule 14", [["Dockerfile", "set", ["FROM node:24.24.0@sha256:abc\n"].join("")]]],
  [
    "Dockerfile with a second digest",
    "rule 14",
    [["Dockerfile", "set", ["FROM node:24.24.0@sha256:@@HEX@@@sha256:@@HEX@@\n"].join("")]],
  ],
  [
    "Dockerfile on the docker.io library path",
    "ok",
    [["Dockerfile", "set", ["FROM docker.io/library/node:24.24.0-bookworm-slim\n"].join("")]],
  ],
  [
    "Dockerfile on the explicit registry port",
    "ok",
    [["Dockerfile", "set", ["FROM registry-1.docker.io:443/library/node:24.24.0\n"].join("")]],
  ],
  ["Dockerfile on another registry", "ok", [["Dockerfile", "set", ["FROM ghcr.io/x/node:24\n"].join("")]]],
  ["Dockerfile on an untagged node image", "rule 14", [["Dockerfile", "set", ["FROM node\n"].join("")]]],
  [
    "Dockerfile on an alpine minor with a stage",
    "ok",
    [["Dockerfile", "set", ["FROM node:24.24.0-alpine3.20 AS build\n"].join("")]],
  ],
  ["Dockerfile on the slim variant", "ok", [["Dockerfile", "set", ["FROM node:24.24.0-slim\n"].join("")]]],
  [
    "Dockerfile on the trixie slim variant",
    "ok",
    [["Dockerfile", "set", ["FROM node:24.24.0-trixie-slim\n"].join("")]],
  ],
  ["Dockerfile on an unknown suffix", "rule 14", [["Dockerfile", "set", ["FROM node:24.24.0-rc1\n"].join("")]]],
  [
    "Dockerfile that reuses a stage",
    "ok",
    [["Dockerfile", "set", ["FROM node:24.24.0 AS Build\n", "FROM build\n"].join("")]],
  ],
  [
    "Dockerfile that installs nodejs with apt",
    "rule 14",
    [["Dockerfile", "set", ["FROM node:24.24.0\n", "RUN apt-get install -y nodejs\n"].join("")]],
  ],
  [
    "Dockerfile that installs nodejs across a continued line",
    "rule 14",
    [["Dockerfile", "set", ["FROM node:24.24.0\n", "RUN apt-get \\\n", "  install nodejs\n"].join("")]],
  ],
  [
    "Dockerfile that installs curl with apt",
    "ok",
    [["Dockerfile", "set", ["FROM node:24.24.0\n", "RUN apt-get install -y curl\n"].join("")]],
  ],
  [
    "Dockerfile that downloads a Node tarball",
    "rule 14",
    [
      [
        "Dockerfile",
        "set",
        [
          "FROM node:24.24.0\n",
          "RUN curl -fsSL https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz | tar -x\n",
        ].join(""),
      ],
    ],
  ],
  [
    "Dockerfile that downloads a Node archive with wget",
    "rule 14",
    [
      [
        "Dockerfile",
        "set",
        ["FROM node:24.24.0\n", "RUN wget https://nodejs.org/dist/v24.24.0/node-v24.24.0.tar.gz\n"].join(""),
      ],
    ],
  ],
  [
    "Dockerfile that runs mise install node",
    "rule 14",
    [["Dockerfile", "set", ["FROM node:24.24.0\n", "RUN mise install node@24\n"].join("")]],
  ],
  [
    "Dockerfile that runs volta install node",
    "rule 14",
    [["Dockerfile", "set", ["FROM node:24.24.0\n", "RUN volta install node\n"].join("")]],
  ],
  [
    "Dockerfile that runs nvm install 24",
    "rule 14",
    [["Dockerfile", "set", ["FROM node:24.24.0\n", "RUN nvm install 24\n"].join("")]],
  ],
  [
    "Dockerfile that runs nvm install v24",
    "rule 14",
    [["Dockerfile", "set", ["FROM node:24.24.0\n", "RUN nvm install v24\n"].join("")]],
  ],
  ["Dockerfile that echoes", "ok", [["Dockerfile", "set", ["FROM node:24.24.0\n", 'RUN echo "hello"\n'].join("")]]],
  [
    "Dockerfile that installs nodejs in a substitution",
    "rule 14",
    [["Dockerfile", "set", ["FROM node:24.24.0\n", "RUN echo $(apt-get install nodejs)\n"].join("")]],
  ],
  ["Dockerfile with a bare FROM", "ok", [["Dockerfile", "set", ["FROM\n", "RUN echo ok\n"].join("")]]],
  [
    "Dockerfile with no node pin",
    "rule 6",
    [
      [".mise.toml", "remove"],
      ["Dockerfile", "set", ["FROM node:24.24.0\n"].join("")],
    ],
  ],
  [
    "Dockerfile with an unreadable substitution",
    "ok",
    [["Dockerfile", "set", ["FROM node:24.24.0\n", "RUN echo $(echo\n"].join("")]],
  ],
];

await test("the shell reader, command splitter, and install detection read quotes and separators", () => {
  runRows(commandRows(SCANNER_ROWS));
});

await test("the pnpm, npm, yarn, and corepack install spellings are judged by their frozen-lockfile form", () => {
  runRows(commandRows(INSTALL_ROWS));
});

await test("the command launchers, env and timeout wrappers, and shell payloads reach the install they run", () => {
  runRows(commandRows(LAUNCHER_ROWS));
});

await test("the mise, setup-node, and retirement provisioning orders hold", () => {
  runRows(PROVISIONING_ROWS);
});

await test("the package, lockfile, pin, mise, formatter, and typecheck rules refuse each drift", () => {
  runRows(PACKAGE_ROWS);
});

await test("the oxlint category, class heading, reason, and suppression rules hold", () => {
  runRows(OXLINT_ROWS);
});

await test("the workflow structure, YAML merge, and local action rules hold", () => {
  runRows(WORKFLOW_ROWS);
});

await test("the Dockerfile Node image and Node install rules hold", () => {
  runRows(DOCKERFILE_ROWS);
});

await test("a clean tree passes, and the entry's success line names the rules that were run", () => {
  withRepository((repo) => {
    const result = checkWith(repo, []);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.ok(result.stdout.startsWith("js-toolchain: rules 1-3, 6-9, 14, and 15 hold"));
    assert.ok(result.stdout.endsWith(" tracked files\n"));
  });
});

await test("a directory that Git cannot list, or that lists no files, is refused rather than passed", () => {
  const plain = mkdtempSync(path.join(os.tmpdir(), "toolchain-plain-"));
  const empty = mkdtempSync(path.join(os.tmpdir(), "toolchain-empty-"));
  try {
    assert.throws(() => runToolchainCheck(plain, isolatedGitEnv({ GIT_CEILING_DIRECTORIES: path.dirname(plain) })));
    initRepository(empty, { ceiling: path.dirname(empty) });
    assert.throws(() => runToolchainCheck(empty, isolatedGitEnv({ GIT_CEILING_DIRECTORIES: path.dirname(empty) })));
  } finally {
    rmSync(plain, { force: true, recursive: true });
    rmSync(empty, { force: true, recursive: true });
  }
});

await test("a frozen install nested in seventeen shell payloads is refused, not read through", () => {
  let command = "pnpm install --frozen-lockfile";
  for (let level = 0; level < NESTED_SHELL_LEVELS; level += 1) {
    command = `sh -c "${doubleQuoted(command)}"`;
  }
  const text = [
    "name: Test",
    "on: push",
    "jobs:",
    "  test:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: jdx/mise-action@138657d3802327733c2c415677eb495ff96a46ca # v5.6.0",
    "        with:",
    "          install_args: node pnpm",
    "      - name: Retire bundled npm from managed Node",
    '        run: python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"',
    `      - run: ${JSON.stringify(command)}`,
    "",
  ].join("\n");
  withRepository((repo) => {
    const result = checkWith(repo, [[WORKFLOW, "set", text]]);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /^rule 4: /u);
    assert.ok(result.stderr.includes("does not run pnpm install --frozen-lockfile"));
  });
});

await test("the checked element accessor returns a present element and refuses an absent one", () => {
  assert.equal(element(["first", "second"], 1), "second");
  assert.throws(() => element(["only"], 1), RangeError);
});
