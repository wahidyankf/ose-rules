// Tests for agent-hippo-guard.mjs and its lib modules. The guard exits 0 when it reads its payload; what varies is
// whether
// a deny payload is written. Both directions are asserted: a guard verified only on its denying cases would pass while
// denying everything, which in a PreToolUse hook means the session cannot run any command at all.
//
// The command table is the characterization of the shell guard it replaced: each row is a case the shell guard's own
// test asserted, with the same verdict. The verdict of a deny is checked by shape, not only by its presence, because a
// hook that prints prose is inert while looking non-empty.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
  closeSync,
  openSync,
  readFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runHippoGuard } from "./lib/hippo-guard.mjs";
import { npmCommand } from "./lib/hippo-guard-tools.mjs";
import { initRepository, isolatedGitEnv } from "./lib/git-fixture.mjs";

for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) {
    Reflect.deleteProperty(process.env, name);
  }
}
Object.assign(process.env, isolatedGitEnv());

/** The mode a fixture script takes, owner-executable and readable by others. */
const EXECUTABLE = 0o755;
/** The shortest reason a deny payload carries, in characters. */
const MIN_REASON_LENGTH = 80;
/** The status the guard exits with when it cannot run, so a refusal still stands. */
const FAILED_CLOSED_STATUS = 2;
/** The status jq exits with on a payload it cannot read. */
const JQ_ERROR_STATUS = 5;
/** @type {Promise<void>[]} */
const pending = [];
/**
 * Registers a test; the file waits for every registration at its end.
 * @param {string} title - the test's title
 * @param {() => void | Promise<void>} fn - the test body
 */
const check = (title, fn) => {
  pending.push(test(title, fn));
};

const ENTRY = path.join(import.meta.dirname, "agent-hippo-guard.mjs");
const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), "hippo-guard-")));
process.on("exit", () => {
  rmSync(scratch, { force: true, recursive: true });
});

// A consuming repository: a git checkout holding an executable ./hippo and a hippo.lock.
const consumer = path.join(scratch, "consumer");
initRepository(consumer, { ceiling: scratch });
writeFileSync(path.join(consumer, "hippo"), "#!/bin/sh\n");
chmodSync(path.join(consumer, "hippo"), EXECUTABLE);
writeFileSync(path.join(consumer, "hippo.lock"), "");

/**
 * The payload a Bash tool call sends, for one command.
 * @param {string} command
 * @returns {string}
 */
function bashPayload(command) {
  return JSON.stringify({ tool_input: { command }, tool_name: "Bash" });
}

/**
 * A property of a value that may not be an object, read as unknown.
 * @param {unknown} value - the value that holds the property
 * @param {string} key - the property's name
 * @returns {unknown} the property
 */
function fieldOf(value, key) {
  /** @type {unknown} */
  const found = typeof value === "object" && value !== null ? Reflect.get(value, key) : null;
  return found;
}

/**
 * The fields of the hook output a deny payload carries, read from JSON text.
 * @param {string} stdout - the guard's standard output
 * @returns {{ hookEventName: unknown, permissionDecision: unknown, permissionDecisionReason: unknown }} the fields
 */
function hookOutputOf(stdout) {
  /** @type {unknown} */
  const payload = JSON.parse(stdout);
  const output = fieldOf(payload, "hookSpecificOutput");
  return {
    hookEventName: fieldOf(output, "hookEventName"),
    permissionDecision: fieldOf(output, "permissionDecision"),
    permissionDecisionReason: fieldOf(output, "permissionDecisionReason"),
  };
}

/**
 * Asserts the guard refuses a payload: status 0, and a deny payload of the shape a PreToolUse hook reads.
 * @param {{ status: number, stdout: string }} result
 */
function assertDenies(result) {
  assert.equal(result.status, 0);
  const output = hookOutputOf(result.stdout);
  assert.equal(output.hookEventName, "PreToolUse");
  assert.equal(output.permissionDecision, "deny");
  assert.ok(typeof output.permissionDecisionReason === "string");
  assert.ok(output.permissionDecisionReason.length > MIN_REASON_LENGTH);
}

/**
 * Asserts the guard allows a payload: status 0, and silence.
 * @param {{ status: number, stdout: string }} result
 */
function assertAllows(result) {
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
}

/**
 * Asserts one table row, whose verdict is "denies" or "allows".
 * @param {string} payload
 * @param {string} want
 */
function assertVerdict(payload, want) {
  const result = runHippoGuard(payload, consumer);
  if (want === "denies") {
    assertDenies(result);
  } else {
    assertAllows(result);
  }
}

// Each row: the label, the command, and the verdict the shell guard gave it.
/** @type {Array<[string, string, string]>} */
const COMMAND_CASES = [
  ["empty command string", "", "allows"],
  [
    "canonical guarded form",
    "rtk ./hippo run --class transactional --resource-tier standard --disk-path . -- npm install",
    "allows",
  ],
  [
    "guarded without rtk",
    "./hippo run --class ephemeral --resource-tier heavy --disk-path . -- npm exec nx -- run app:build",
    "allows",
  ],
  [
    "guarded after a cd",
    "cd apps/ose-id-be && ../../hippo run --class ephemeral --resource-tier heavy --disk-path . -- dotnet build",
    "allows",
  ],
  [
    "guarded fan-out",
    "rtk ./hippo run --class ephemeral --resource-tier heavy --disk-path . -- npm exec nx -- affected -t build",
    "allows",
  ],
  ["hippo on PATH", "hippo run --class ephemeral --resource-tier standard --disk-path . -- cargo test", "allows"],
  ["hippo status is not compute", "rtk ./hippo status", "allows"],
  ["npm run script", "rtk npm run build", "allows"],
  ["npm run with args", "rtk npm run test -- --watch=false", "allows"],
  ["npm test alias", "rtk npm test", "allows"],
  ["git status", "rtk git status", "allows"],
  ["reading a file", "rtk cat package.json", "allows"],
  ["listing", "rtk ls apps/", "allows"],
  ["tool version", "rtk dotnet --version", "allows"],
  ["npx tool version", "rtk npx playwright --version", "allows"],
  ["cargo version", "cargo --version", "allows"],
  ["npm help", "npm --help", "allows"],
  ["tool subcommand help", "rtk nx run --help", "allows"],
  ["dotnet metadata verb", "rtk dotnet --list-sdks", "allows"],
  ["cargo metadata is not compute", "rtk cargo metadata --format-version 1", "allows"],
  ["mix help is not compute", "rtk mix --help", "allows"],
  ["unguarded npm install", "rtk npm install", "denies"],
  ["unguarded npm ci", "npm ci", "denies"],
  ["unguarded npm exec", "rtk npm exec nx -- run ose-id-be:test:quick", "denies"],
  [
    "the exact fan-out that exhausted the host",
    "rtk npm exec nx -- run-many -t typecheck,lint,test:quick -p ose-id-be,ose-id-web",
    "denies",
  ],
  ["unguarded npx", "rtk npx nx run ose-id-web:build", "denies"],
  ["unguarded npx playwright", "npx playwright test", "denies"],
  ["npx no-install oxfmt check", "npx --no-install oxfmt --check x.md", "allows"],
  ["rtk npx no-install markdownlint-cli2", "rtk npx --no-install markdownlint-cli2 '**/*.md'", "allows"],
  ["npm exec no separator markdownlint-cli2", 'npm exec --no -- markdownlint-cli2 "**/*.md"', "allows"],
  ["npm exec no-flag oxfmt without separator", "npm exec --no oxfmt -- --help", "allows"],
  ["rtk npm exec no-flag oxfmt with separator", "rtk npm exec --no -- oxfmt --check .", "allows"],
  ["env assignment before an admitted tool", "CI=1 npx --no-install oxfmt --check .", "allows"],
  ["path-qualified npx before an admitted tool", "/usr/bin/npx --no-install oxfmt --check .", "allows"],
  ["admitted oxfmt with an output redirect", "npx --no-install oxfmt --check . >/tmp/oxfmt.log", "allows"],
  ["npx --no oxfmt write", "npx --no oxfmt --write .", "denies"],
  ["rtk npx --no markdownlint-cli2", "rtk npx --no markdownlint-cli2 '**/*.md'", "denies"],
  ["npx oxfmt without a no-install flag", "npx oxfmt --check x.md", "denies"],
  ["npm exec oxfmt without a no-install flag", "npm exec -- oxfmt --check .", "denies"],
  ["npm exec no-install spelling still installs", "npm exec --no-install -- oxfmt --check .", "denies"],
  ["npx no-install other tool", "npx --no-install eslint .", "denies"],
  ["pnpm exec admitted oxfmt check", "pnpm exec oxfmt --check .", "allows"],
  ["rtk pnpm exec admitted markdownlint-cli2", "rtk pnpm exec markdownlint-cli2 '**/*.md'", "allows"],
  ["pnpm exec other tool", "pnpm exec eslint .", "denies"],
  ["pnpm exec oxfmt with a version suffix", "pnpm exec oxfmt@0.82.0 --check .", "denies"],
  ["pnpm install", "pnpm install", "denies"],
  ["pnpm i", "pnpm i", "denies"],
  ["pnpm add", "pnpm add left-pad", "denies"],
  ["pnpm dlx", "pnpm dlx create-foo", "denies"],
  ["rtk pnpm install frozen lockfile", "rtk pnpm install --frozen-lockfile", "denies"],
  ["pnpm -C flag before install", "pnpm -C apps install", "denies"],
  ["pnpm dir flag before add", "pnpm --dir apps add left-pad", "denies"],
  ["pnpm filter flag before dlx", "pnpm --filter ./apps dlx create-foo", "denies"],
  ["pnpm recursive flag before install", "pnpm -r install", "denies"],
  ["pnpm reporter value before i", "pnpm --reporter append-only i", "denies"],
  ["pnpm update", "pnpm update", "denies"],
  ["pnpm up", "pnpm up left-pad", "denies"],
  ["pnpm upgrade", "pnpm upgrade", "denies"],
  ["pnpm fetch", "pnpm fetch", "denies"],
  ["pnpm rebuild", "pnpm rebuild", "denies"],
  ["pnpm rb", "pnpm rb", "denies"],
  ["pnpm create", "pnpm create vite app", "denies"],
  ["pnpm x", "pnpm x create-foo", "denies"],
  ["pnpm install-test", "pnpm install-test", "denies"],
  ["pnpm it", "pnpm it", "denies"],
  ["pnpm remove", "pnpm remove left-pad", "denies"],
  ["pnpm rm", "pnpm rm left-pad", "denies"],
  ["pnpm uninstall", "pnpm uninstall left-pad", "denies"],
  ["pnpm un", "pnpm un left-pad", "denies"],
  ["pnpm -C apps exec eslint", "pnpm -C apps exec eslint .", "denies"],
  ["pnpm recursive exec other tool", "pnpm -r exec eslint .", "denies"],
  ["pnpm -C apps exec admitted oxfmt", "pnpm -C apps exec oxfmt --check .", "allows"],
  ["pnpm -r exec admitted markdownlint-cli2", "pnpm -r exec markdownlint-cli2 '**/*.md'", "allows"],
  ["pnpm -C apps run script", "pnpm -C apps run build", "allows"],
  ["pnpm recursive test script", "pnpm -r test", "allows"],
  ["rtk pnpm -C apps run script", "rtk pnpm -C apps run build", "allows"],
  ["pnpm with runs another pnpm version", "pnpm with 11 install", "denies"],
  ["pnpm store add fetches packages", "pnpm store add left-pad", "denies"],
  ["pnpm store status is denied with the whole store verb", "pnpm store status", "denies"],
  ["pnpm approve-builds grants build scripts", "pnpm approve-builds", "denies"],
  ["pnpm approve grants build scripts", "pnpm approve left-pad", "denies"],
  ["pnpm permissions approve grants build scripts", "pnpm permissions approve left-pad", "denies"],
  ["pnpm pm namespace reaches approve-builds", "pnpm pm approve-builds", "denies"],
  ["pnpm uni is an alias of uninstall", "pnpm uni left-pad", "denies"],
  ["pnpm ln is an alias of link", "pnpm ln ../dep", "denies"],
  ["pnpm link installs", "pnpm link ../dep", "denies"],
  ["pnpm unlink reinstalls", "pnpm unlink left-pad", "denies"],
  ["pnpm dedupe installs", "pnpm dedupe", "denies"],
  ["pnpm patch prepares a dependency change", "pnpm patch left-pad", "denies"],
  ["pnpm patch-commit writes a dependency change", "pnpm patch-commit ./patch", "denies"],
  ["pnpm patch-remove", "pnpm patch-remove left-pad", "denies"],
  ["pnpm pack runs lifecycle scripts", "pnpm pack", "denies"],
  ["pnpm pack-app compiles an executable", "pnpm pack-app ./main.cjs", "denies"],
  ["pnpm publish runs lifecycle scripts", "pnpm publish", "denies"],
  ["pnpm stage publishes", "pnpm stage", "denies"],
  ["pnpm version runs version scripts", "pnpm version patch", "denies"],
  ["pnpm prune runs scripts", "pnpm prune", "denies"],
  ["pnpm doctor may benchmark installs", "pnpm doctor --benchmark", "denies"],
  ["pnpm init may fetch pnpm", "pnpm init --init-package-manager", "denies"],
  ["pnpm shim writes launchers", "pnpm shim", "denies"],
  ["pnpm setup fetches pnpm", "pnpm setup", "denies"],
  ["pnpm env fetches node", "pnpm env use --global 24", "denies"],
  ["pnpm runtime fetches a runtime", "pnpm runtime set node 22 -g", "denies"],
  ["pnpm rt alias of runtime", "pnpm rt set node 22 -g", "denies"],
  ["pnpm self-update replaces pnpm", "pnpm self-update 9", "denies"],
  ["pnpm edit changes a dependency", "pnpm edit left-pad", "denies"],
  ["pnpm ignored-builds only lists", "pnpm ignored-builds", "allows"],
  ["pnpm outdated reads the registry", "pnpm outdated", "allows"],
  ["pnpm v is view, a registry read", "pnpm v left-pad", "allows"],
  ["pnpm unknown verb runs a bin", "pnpm fakebin hello", "denies"],
  ["pnpm script shorthand is not a pnpm command", "pnpm lint", "denies"],
  ["pnpm admitted tool by shorthand", "pnpm oxfmt --check .", "allows"],
  ["pnpm admitted markdown tool by shorthand", "pnpm markdownlint-cli2 '**/*.md'", "allows"],
  ["pnpm run script", "pnpm run lint", "allows"],
  ["pnpm test verb", "pnpm test", "allows"],
  ["pnpm version flag", "pnpm --version", "allows"],
  ["pnpm help verb", "pnpm help", "allows"],
  ["pnpm ci", "pnpm ci", "denies"],
  ["pnpm clean-install", "pnpm clean-install", "denies"],
  ["pnpm ic", "pnpm ic", "denies"],
  ["pnpm pipeline", "pnpm pipeline", "denies"],
  ["pnpm multi exec", "pnpm multi exec eslint .", "denies"],
  ["pnpm m exec", "pnpm m exec eslint .", "denies"],
  ["pnpm deploy", "pnpm deploy out", "denies"],
  ["pnpm store-dir value before install", "pnpm --store-dir /x install", "denies"],
  ["pnpm lockfile-dir value before add", "pnpm --lockfile-dir /x add left-pad", "denies"],
  ["pnpm modules-dir value before dlx", "pnpm --modules-dir /x dlx create-foo", "denies"],
  ["pnpm virtual-store-dir value before install", "pnpm --virtual-store-dir /x install", "denies"],
  ["pnpm cache-dir value before install", "pnpm --cache-dir /x install", "denies"],
  ["pnpm registry value before install", "pnpm --registry https://registry.example.test install", "denies"],
  ["pnpm userconfig value before install", "pnpm --userconfig /x install", "denies"],
  ["pnpm store-dir value before run", "pnpm --store-dir /x run lint", "allows"],
  ["pnpx launches a package", "pnpx create-thing", "denies"],
  ["pnx launches a package", "pnx create-thing", "denies"],
  ["pn install", "pn install", "denies"],
  ["pn add", "pn add left-pad", "denies"],
  ["pn runs a binary", "pn go test ./...", "denies"],
  ["pn exec other tool", "pn exec eslint .", "denies"],
  ["pn dir value before install", "pn -C apps install", "denies"],
  ["corepack pnpm install", "corepack pnpm install", "denies"],
  ["corepack pnpx launches a package", "corepack pnpx create-thing", "denies"],
  ["corepack pn add", "corepack pn add left-pad", "denies"],
  ["corepack yarn install", "corepack yarn install", "denies"],
  ["corepack yarnpkg install", "corepack yarnpkg install", "denies"],
  ["corepack yarn runs a binary", "corepack yarn run eslint .", "denies"],
  ["corepack prepare fetches a manager", "corepack prepare pnpm@12.29.0 --activate", "denies"],
  ["corepack use fetches a manager", "corepack use pnpm@12", "denies"],
  ["bare yarn installs", "yarn", "denies"],
  ["yarn install", "yarn install", "denies"],
  ["yarn add", "yarn add left-pad", "denies"],
  ["yarn exec other tool", "yarn exec eslint .", "denies"],
  ["yarn run falls back to a binary", "yarn run eslint .", "denies"],
  ["yarn run with no name", "yarn run", "denies"],
  ["yarn run flag before the name", "yarn run --silent lint", "denies"],
  ["bare yarnpkg installs", "yarnpkg", "denies"],
  ["yarnpkg install", "yarnpkg install", "denies"],
  ["yarnpkg add", "yarnpkg add left-pad", "denies"],
  ["yarnpkg run falls back to a binary", "yarnpkg run eslint .", "denies"],
  ["pn run a script", "pn run test:quick", "allows"],
  ["pnpm run a script", "pnpm run test:quick", "allows"],
  ["pn exec admitted oxfmt", "pn exec oxfmt --check .", "allows"],
  ["corepack pnpm exec admitted oxfmt", "corepack pnpm exec oxfmt --check .", "allows"],
  ["corepack pnpm run a script", "corepack pnpm run test:quick", "allows"],
  ["corepack pnpm version flag", "corepack pnpm --version", "allows"],
  ["corepack enable", "corepack enable", "allows"],
  ["corepack disable", "corepack disable", "allows"],
  ["yarn run an allowed test script", "yarn run test:quick", "allows"],
  ["yarn run an allowed lint script", "yarn run lint", "allows"],
  ["yarn test", "yarn test", "allows"],
  ["yarn version flag", "yarn --version", "allows"],
  ["yarnpkg run an allowed script", "yarnpkg run test:integration", "allows"],
  ["corepack yarn run an allowed script", "corepack yarn run test:e2e", "allows"],
  ["mise exec pnpm install", "mise exec -- pnpm install", "denies"],
  ["mise x pnpm install", "mise x -- pnpm install", "denies"],
  ["mise x pnpm install without the separator", "mise x pnpm install", "denies"],
  ["mise x pn add", "mise x -- pn add left-pad", "denies"],
  ["mise x yarn install", "mise x -- yarn install", "denies"],
  ["mise x corepack pnpm install", "mise x -- corepack pnpm install", "denies"],
  ["corepack inside mise x inside mise exec", "mise exec -- mise x -- corepack pnpm install", "denies"],
  ["mise x launches xargs", "mise x -- xargs pnpm install", "denies"],
  ["mise x cd value before pnpm install", "mise x -C apps -- pnpm install", "denies"],
  ["mise x jobs value before pnpm install", "mise x --jobs 2 -- pnpm install", "denies"],
  ["mise x global cd before exec", "mise -C apps exec -- pnpm install", "denies"],
  ["mise x command string", "mise x -c 'pnpm install'", "denies"],
  ["mise x long command string", "mise exec --command='pnpm install'", "denies"],
  ["mise x tool argument may install it", "mise x node@24 -- node app.js", "denies"],
  ["mise x unknown option", "mise x --frobnicate -- echo ok", "denies"],
  ["mise x cargo build", "mise x -- cargo build", "denies"],
  ["mise exec pnpm run a script", "mise exec -- pnpm run test:quick", "allows"],
  ["mise x pnpm exec admitted oxfmt", "mise x -- pnpm exec oxfmt --check .", "allows"],
  ["mise x deny-net before a script", "mise x --deny-net -- pnpm run lint", "allows"],
  ["mise x harmless program", "mise x -- echo ok", "allows"],
  ["mise x pnpm version flag", "mise x -- pnpm --version", "allows"],
  ["mise exec help", "mise exec --help", "allows"],
  ["mise version flag", "mise --version", "allows"],
  ["mise other subcommand is not judged here", "mise ls", "allows"],
  ["mise short jobs value before exec", "mise -j 2 exec -- pnpm install", "denies"],
  ["mise long jobs value before x", "mise --jobs 2 x -- pnpm install", "denies"],
  ["mise log-level value before x", "mise --log-level debug x -- pnpm install", "denies"],
  ["mise unknown global option", "mise --frobnicate x -- echo ok", "denies"],
  ["mise env value before x", "mise -E ci x -- pnpm run lint", "allows"],
  ["mise cd value before x", "mise -C apps x -- pnpm test", "allows"],
  ["mise attached jobs before x", "mise --jobs=2 x -- echo ok", "allows"],
  ["mise run a task", "mise run lint", "denies"],
  ["mise r alias of run", "mise r build", "denies"],
  ["mise run after a global option", "mise -C apps run build", "denies"],
  ["mise watch a task", "mise watch build", "denies"],
  ["mise en starts a shell", "mise en", "denies"],
  ["mise tool-stub runs a stub", "mise tool-stub ./bin/tool", "denies"],
  ["mise test-tool runs a tool", "mise test-tool node", "denies"],
  ["mise oci run", "mise oci run", "denies"],
  ["mise prepare installs dependencies", "mise prepare", "denies"],
  ["mise task shorthand", "mise lint", "denies"],
  ["mise tasks lists tasks", "mise tasks ls", "allows"],
  ["mise install is not judged here", "mise install", "allows"],
  ["nohup npm ci", "nohup npm ci", "denies"],
  ["nohup separator pnpm install", "nohup -- pnpm install", "denies"],
  ["timeout npm ci", "timeout 60 npm ci", "denies"],
  ["timeout signal value before pnpm install", "timeout -s KILL 60 pnpm install", "denies"],
  ["timeout attached kill-after before pnpm install", "timeout --kill-after=5 60 pnpm install", "denies"],
  ["timeout unknown option", "timeout -x 60 echo ok", "denies"],
  ["timeout then nohup then npm ci", "timeout 5 nohup npm ci", "denies"],
  ["stdbuf attached mode before pnpm install", "stdbuf -oL pnpm install", "denies"],
  ["stdbuf separate mode before npm ci", "stdbuf -o L npm ci", "denies"],
  ["stdbuf long mode before cargo build", "stdbuf --output=L cargo build", "denies"],
  ["stdbuf unknown option", "stdbuf -z npm ci", "denies"],
  ["mise x timeout pnpm install", "mise x -- timeout 60 pnpm install", "denies"],
  ["nohup harmless program", "nohup echo ok", "allows"],
  ["nohup version flag", "nohup --version", "allows"],
  ["timeout a script", "timeout 60 pnpm run test:quick", "allows"],
  ["timeout kill-after value before admitted oxfmt", "timeout -k 5 60 oxfmt --check .", "allows"],
  ["stdbuf a script", "stdbuf -oL pnpm run lint", "allows"],
  ["npm i", "npm i", "denies"],
  ["npm add", "npm add left-pad", "denies"],
  ["npm in", "npm in", "denies"],
  ["npm ins", "npm ins", "denies"],
  ["npm inst", "npm inst", "denies"],
  ["npm insta", "npm insta", "denies"],
  ["npm instal", "npm instal", "denies"],
  ["npm isnt", "npm isnt", "denies"],
  ["npm isnta", "npm isnta", "denies"],
  ["npm isntal", "npm isntal", "denies"],
  ["npm isntall", "npm isntall", "denies"],
  ["npm install-test", "npm install-test", "denies"],
  ["npm it", "npm it", "denies"],
  ["npm clean-install", "npm clean-install", "denies"],
  ["npm ic", "npm ic", "denies"],
  ["npm install-clean", "npm install-clean", "denies"],
  ["npm isntall-clean", "npm isntall-clean", "denies"],
  ["npm install-ci-test", "npm install-ci-test", "denies"],
  ["npm cit", "npm cit", "denies"],
  ["npm clean-install-test", "npm clean-install-test", "denies"],
  ["npm sit", "npm sit", "denies"],
  ["npm x other tool", "npm x eslint .", "denies"],
  ["corepack npm i", "corepack npm i", "denies"],
  ["mise x npm i", "mise x -- npm i", "denies"],
  ["npm x admitted no-install oxfmt", "npm x --no -- oxfmt --check .", "allows"],
  ["npm run a script", "npm run lint", "allows"],
  ["npm install-ci abbreviates install-ci-test", "npm install-ci", "denies"],
  ["npm clean-install-t abbreviates clean-install-test", "npm clean-install-t", "denies"],
  ["npm install-cl abbreviates install-clean", "npm install-cl", "denies"],
  ["npm isntall-c abbreviates isntall-clean", "npm isntall-c", "denies"],
  ["npm install-clea abbreviates install-clean", "npm install-clea", "denies"],
  ["npm install-te abbreviates install-test", "npm install-te", "denies"],
  ["npm camelCase installTest", "npm installTest", "denies"],
  ["npm exe abbreviates exec", "npm exe eslint .", "denies"],
  ["xargs npm exe other tool", "git ls-files | xargs npm exe eslint", "denies"],
  ["npm exe admitted no-install oxfmt", "npm exe --no -- oxfmt --check .", "allows"],
  ["npm ambiguous prefix names no command", "npm e", "allows"],
  ["npm c is config", "npm c get registry", "allows"],
  ["npm ls", "npm ls", "allows"],
  ["mise version flag before x", "mise --version x -- pnpm install", "denies"],
  ["mise short version flag before x", "mise -V x -- pnpm install", "denies"],
  ["mise quiet and version flags before exec", "mise -q --version exec -- pnpm install", "denies"],
  ["mise short version flag before run", "mise -V run install", "denies"],
  ["mise version flag before a task name", "mise --version lint", "denies"],
  ["mise short version flag alone", "mise -V", "allows"],
  ["gtimeout npm ci", "gtimeout 60 npm ci", "denies"],
  ["gstdbuf pnpm install", "gstdbuf -oL pnpm install", "denies"],
  ["gtimeout unknown option", "gtimeout -x 60 echo ok", "denies"],
  ["gtimeout a script", "gtimeout 60 pnpm run test:quick", "allows"],
  ["gstdbuf a script", "gstdbuf -oL pnpm run lint", "allows"],
  ["yarn run a script outside the list", "yarn run test:validators", "denies"],
  ["yarn run typecheck is outside the list", "yarn run typecheck", "denies"],
  ["yarn run behaviour coverage", "yarn run test:behaviour:coverage", "allows"],
  ["npx no-install markdownlint without cli2", "npx --no-install markdownlint --check .", "denies"],
  ["npx no-install versioned oxfmt", "npx --no-install oxfmt@3 --check .", "denies"],
  ["npx no-install tool by path", "npx --no-install ./node_modules/.bin/oxfmt --check .", "denies"],
  ["npx no-install separator is not accepted", "npx --no-install -- oxfmt --check .", "denies"],
  ["npx no-install with no tool", "npx --no-install", "denies"],
  ["bare npx", "npx", "denies"],
  ["npm exec no-flag other tool", "npm exec --no -- some-other-tool", "denies"],
  ["npx no-install extra flag before the tool", "npx --no-install --package=evil oxfmt --check .", "denies"],
  ["npm exec no-flag extra flag before the tool", 'npm exec --no --call="npm ci" -- oxfmt', "denies"],
  ["allowed oxfmt chained with unguarded npx", "npx --no-install oxfmt --check . && npx eslint .", "denies"],
  [
    "allowed oxfmt chained with unguarded npm exec",
    "npm exec --no -- oxfmt --check . ; npm exec nx -- run app:build",
    "denies",
  ],
  ["allowed oxfmt then unguarded npm ci by or", "npx --no-install oxfmt --check . || npm ci", "denies"],
  [
    "allowed oxfmt piped to unguarded exec",
    "npx --no-install oxfmt --check . | npm exec nx -- run app:build",
    "denies",
  ],
  ["allowed oxfmt with an unguarded substitution", "npx --no-install oxfmt --check . $(npm ci)", "denies"],
  ["allowed oxfmt with an unguarded backtick", "npx --no-install oxfmt --check . `npm ci`", "denies"],
  ["allowed oxfmt then unguarded command on a new line", "npx --no-install oxfmt --check .\nnpm ci", "denies"],
  ["direct oxfmt is not guarded", "oxfmt --check .", "allows"],
  ["direct markdownlint-cli2 is not guarded", 'markdownlint-cli2 "**/*.md"', "allows"],
  ["node_modules oxfmt is not guarded", "./node_modules/.bin/oxfmt --check .", "allows"],
  ["bare nx run", "rtk nx run ose-id-web:build", "denies"],
  ["bare nx affected", "nx affected -t test:quick", "denies"],
  ["nx substring is not nx", "rtk ls linux-nxdomain", "allows"],
  ["unguarded dotnet build", "rtk dotnet build apps/ose-id-be/src/OseId.Host/OseId.Host.csproj", "denies"],
  ["unguarded dotnet test", "dotnet test", "denies"],
  ["unguarded dotnet publish", "rtk dotnet publish -c Release", "denies"],
  ["unguarded dotnet format", "rtk dotnet format --verify-no-changes", "denies"],
  ["unguarded cargo test", "rtk cargo test --workspace", "denies"],
  ["unguarded cargo xtask", "cargo xtask ci", "denies"],
  ["unguarded cargo clippy", "rtk cargo clippy --all-targets", "denies"],
  ["unguarded mix deps.get", "rtk mix deps.get", "denies"],
  ["unguarded mix test", "mix test", "denies"],
  ["unguarded mix phx.server", "rtk mix phx.server", "denies"],
  ["unguarded go test", "go test ./...", "denies"],
  ["go test behind rtk", "rtk go test ./...", "denies"],
  ["go build after a cd", "cd x && go build", "denies"],
  ["go vet", "go vet ./...", "denies"],
  ["go run", "go run ./cmd/tool", "denies"],
  ["go install", "go install ./...", "denies"],
  ["go generate", "go generate ./...", "denies"],
  ["go get", "go get example.com/mod@latest", "denies"],
  ["go fix compiles packages", "go fix ./...", "denies"],
  ["go mod download", "go mod download", "denies"],
  ["go mod tidy behind rtk", "rtk go mod tidy", "denies"],
  ["go mod vendor", "go mod vendor", "denies"],
  ["go mod verify hashes the module cache", "go mod verify", "denies"],
  ["go work sync", "go work sync", "denies"],
  ["go work vendor", "go work vendor", "denies"],
  ["go tool runs a named tool", "go tool golangci-lint run", "denies"],
  ["go -C before the subcommand", "go -C tools test ./...", "denies"],
  ["repeated go -C", "go -C a -C b build ./...", "denies"],
  ["go -C then a guarded mod verb", "rtk go -C tools mod tidy", "denies"],
  ["go behind an environment assignment", "GOFLAGS=-mod=mod go test ./...", "denies"],
  ["path-qualified go", "/usr/local/go/bin/go test ./...", "denies"],
  ["quoted go program", '"go" test ./...', "denies"],
  ["go test in a then branch", "if true; then go test ./...; fi", "denies"],
  ["go vet inside a command substitution", "echo $(go vet ./...)", "denies"],
  ["go test chained after a read", "rtk git status && go test ./...", "denies"],
  ["find -exec go vet", "find . -name '*.go' -exec go vet {} +", "denies"],
  ["go mod download with quoted words", 'go "mod" "download"', "denies"],
  ["go with an attached -C directory", "go -Cdir test ./...", "denies"],
  ["go test as the second stage of a pipe", "cat x | go test ./...", "denies"],
  ["go -C behind an environment assignment", "GOFLAGS=x go -C d vet", "denies"],
  ["bare go mod prints help", "go mod", "allows"],
  [
    "go test inside its boundary",
    "./hippo run --class ephemeral --resource-tier standard --disk-path . -- go test ./...",
    "allows",
  ],
  [
    "rtk go vet inside its boundary",
    "rtk ./hippo run --class ephemeral --resource-tier standard --disk-path . -- go vet ./...",
    "allows",
  ],
  ["go version", "go version", "allows"],
  ["rtk go version", "rtk go version", "allows"],
  ["go env", "go env GOPATH", "allows"],
  ["go help", "go help test", "allows"],
  ["go list reads package metadata", "go list ./...", "allows"],
  ["go doc reads sources", "go doc fmt", "allows"],
  ["go fmt is a formatter, like gofmt", "go fmt ./...", "allows"],
  ["gofmt is not the go command", "gofmt -l .", "allows"],
  ["go mod graph reads the graph", "go mod graph", "allows"],
  ["go mod edit rewrites go.mod without compute", "go mod edit -require=example.com/x@v1.0.0", "allows"],
  ["go clean spawns nothing", "go clean -cache", "allows"],
  ["go work init", "go work init ./a", "allows"],
  ["bare go tool lists the tools", "go tool", "allows"],
  ["go test help", "go test -h", "allows"],
  ["go test long help", "rtk go test --help", "allows"],
  ["go -C with a metadata verb", "go -C tools list ./...", "allows"],
  ["grep for a go verb", "grep -rn 'go test' docs/", "allows"],
  ["echo of a go verb", "echo go build", "allows"],
  ["search pattern naming a go verb", "rg 'go vet' --glob '*.md'", "allows"],
  ["commit message naming a go verb", "rtk git commit -m 'go test passes'", "allows"],
  ["grep for a guarded verb", "rtk grep -rn 'npm install' docs/", "allows"],
  ["ripgrep for a guarded verb", "rg 'dotnet build' --glob '*.md'", "allows"],
  ["grep piped to head", "rtk grep -rn 'npm exec' . | head -30", "allows"],
  ["prose in an echo", "echo 'run npm install first'", "allows"],
  ["prose in an echo with a pipe", "echo 'run npm install first' | tee /tmp/note", "allows"],
  ["a filename containing a verb", "rtk cat docs/npm-install-notes.md", "allows"],
  ["a flag value containing a verb", "rtk git log --grep 'cargo build' --oneline", "allows"],
  ["verb after cd and &&", "cd apps/ose-id-web && npm install", "denies"],
  ["verb after a semicolon", "rtk git status; npm ci", "denies"],
  ["verb as the second stage of a pipe", "rtk echo hi | npm exec nx -- run app:build", "denies"],
  ["verb behind an env assignment", "CI=1 npm install", "denies"],
  ["verb behind rtk and an env assignment", "rtk NODE_ENV=test npm exec nx -- run app:test", "denies"],
  ["PATH-qualified invocation", "/usr/local/bin/npm install", "denies"],
  ["verb inside a subshell", "(cd apps/x && dotnet build)", "denies"],
  ["verb inside a command substitution", "echo $(npm exec nx -- show projects)", "denies"],
  ["build with a trailing help-shaped arg", "rtk npm exec nx -- run app:build --help", "denies"],
  ["dotnet test with trailing -v", "rtk dotnet test -v", "denies"],
  ["subcommand help flag that is not last", "rtk nx run app:build --help extra", "denies"],
  ["verb plus a bare help flag prints help only", "cargo test -h", "allows"],
  ["verb plus an argument and a help flag", "cargo test --workspace -h", "denies"],
  ["trailing semicolon", "rtk npm install; echo done", "denies"],
  ["trailing redirect", "rtk dotnet build >/tmp/out.log", "denies"],
  ["trailing ampersand backgrounding", "npx playwright test &", "denies"],
  ["unguarded command chained after a read", "rtk git status && npm exec nx -- run app:build", "denies"],
  ["unguarded command in a semicolon chain", "cd apps/ose-id-web; npx next build", "denies"],
  ["consuming repository still denies", "rtk npm install", "denies"],
  ["xargs npm ci after a no-install oxfmt pipe (gap A)", "npx --no-install oxfmt --check . | xargs npm ci", "denies"],
  ["xargs npm ci", "xargs npm ci", "denies"],
  ["xargs npm exec nx", "git ls-files | xargs npm exec nx -- run app:build", "denies"],
  ["xargs npm with the verb supplied by stdin", "echo ci | xargs npm", "denies"],
  ["xargs replace-string program", "echo ci | xargs -I{} npm {} ci", "denies"],
  ["xargs -i replace option", "echo ci | xargs -i npm ci", "denies"],
  ["xargs long replace option", "echo ci | xargs --replace=X npm ci", "denies"],
  ["xargs unknown option may hide the program", "xargs --bogus npm ci", "denies"],
  ["xargs with a numeric value before the program", "xargs -n 1 npm ci", "denies"],
  ["xargs runs sh", "xargs sh -c 'npm ci'", "denies"],
  ["xargs runs a non-exempt tool by decision", "git status | xargs rm", "denies"],
  ["xargs runs grep, refused by decision", "git ls-files | xargs grep -l foo", "denies"],
  ["xargs quoted program name", 'xargs "npm" ci', "denies"],
  ["xargs exempt tool by path", "xargs /usr/bin/oxfmt --check", "denies"],
  ["xargs npx without a no-install flag", "xargs npx oxfmt --check", "denies"],
  ["xargs npx with the no-install flag refused", "xargs npx --no oxfmt --check", "denies"],
  ["xargs npx tool supplied only by stdin", "echo oxfmt | xargs npx --no-install", "denies"],
  ["xargs npm exec tool supplied only by stdin", "echo oxfmt | xargs npm exec --no --", "denies"],
  ["xargs npm exec with a non-exempt tool", "git ls-files | xargs npm exec --no -- eslint", "denies"],
  ["xargs running find with an exec", "xargs find . -exec npm ci {} ;", "denies"],
  ["xargs behind rtk", "rtk xargs npm ci", "denies"],
  ["xargs by path", "/usr/bin/xargs npm ci", "denies"],
  ["xargs after a conjunction", "true && xargs npm ci", "denies"],
  ["xargs inside a command substitution", "echo $(xargs npm ci)", "denies"],
  ["xargs running env", "git ls-files -z | xargs -0 -n1 env npm ci", "denies"],
  ["find -exec a guarded tool", String.raw`find . -name x -exec npm ci \;`, "denies"],
  ["find -exec with a plus terminator", "find . -name '*.md' -exec npm ci {} +", "denies"],
  ["find -execdir a guarded tool", String.raw`find . -execdir npm ci {} \;`, "denies"],
  ["find -ok a guarded tool", String.raw`find . -ok npm ci \;`, "denies"],
  ["find -okdir a guarded tool", String.raw`find . -okdir npm ci {} \;`, "denies"],
  ["find -exec a shell", String.raw`find . -exec sh -c 'npm ci' \;`, "denies"],
  ["find -exec with a placeholder program", String.raw`find . -exec {} \;`, "denies"],
  ["find -exec with no command", String.raw`find . -exec \;`, "denies"],
  ["find -exec inside an escaped group", String.raw`find . \( -name x -exec npm ci \; \)`, "denies"],
  ["find -exec with a quoted keyword", String.raw`find . "-exec" npm ci \;`, "denies"],
  ["find -exec npx without a no-install flag", "find . -exec npx oxfmt {} +", "denies"],
  ["find -exec npx whose tool is a placeholder", String.raw`find . -exec npx --no-install {} \;`, "denies"],
  ["find -exec npm exec with a non-exempt tool", "find . -exec npm exec --no -- eslint {} +", "denies"],
  ["find -exec after an exempt one", String.raw`find . -exec oxfmt --check {} \; -exec npm ci \;`, "denies"],
  ["find running find with an exec", String.raw`xargs find . -exec npm ci \;`, "denies"],
  ["xargs with no program runs echo", "git ls-files | xargs", "allows"],
  ["xargs echo", "echo npm ci | xargs echo", "allows"],
  ["xargs echo with harmless options", "git ls-files | xargs -r -0 echo", "allows"],
  ["xargs --version", "xargs --version", "allows"],
  ["xargs exempt oxfmt", "git ls-files '*.md' | xargs oxfmt --check", "allows"],
  [
    "xargs exempt oxfmt with separate and attached values",
    "git ls-files -z | xargs -0 -n 1 -P 4 oxfmt --check",
    "allows",
  ],
  ["xargs exempt oxfmt with a separate delimiter value", "git ls-files | xargs -d , oxfmt --check", "allows"],
  ["xargs no-install oxfmt", "xargs npx --no-install oxfmt --check", "allows"],
  [
    "xargs npm exec no-install markdownlint-cli2",
    "git ls-files '*.md' | xargs npm exec --no -- markdownlint-cli2",
    "allows",
  ],
  ["find -exec exempt oxfmt", "find . -name '*.md' -exec oxfmt --check {} +", "allows"],
  [
    "find -exec no-install markdownlint-cli2",
    "find . -name '*.md' -exec npx --no-install markdownlint-cli2 {} +",
    "allows",
  ],
  ["find -exec echo", String.raw`find . -exec echo {} \;`, "allows"],
  ["find without an exec action is not a launcher", "find . -name '*.md' -print", "allows"],
  ["grep text naming a launcher is prose", "grep -rn 'xargs npm ci' docs/", "allows"],
  ["guarded command in a then branch", "if true; then npm ci; fi", "denies"],
  ["guarded command in a while body", "while false; do npm ci; done", "denies"],
  ["guarded command after a negation", "! npm ci", "denies"],
  ["guarded command in a brace group", "{ npm ci; }", "denies"],
  ["path-qualified env hides nothing", "/usr/bin/env npm ci", "denies"],
  ["path-qualified nice hides nothing", "/usr/bin/nice npm ci", "denies"],
  ["exempt tool in a then branch", "if true; then oxfmt --check .; fi", "allows"],
  ["harmless command in a then branch", "if true; then echo ok; fi", "allows"],
  ["nice with an option", "nice -n 5 npm ci", "denies"],
  ["env with an option", "env -i npm ci", "denies"],
  ["sudo with an option", "sudo -u root npm ci", "denies"],
  ["time with an option", "time -p npm ci", "denies"],
  ["quoted guarded program", '"npm" ci', "denies"],
  ["quoted guarded verb", 'npm "ci"', "denies"],
  ["quoted program behind rtk", 'rtk "npm" ci', "denies"],
  ["backslash-escaped program", String.raw`\npm ci`, "denies"],
  ["quoted cargo program", '"cargo" test', "denies"],
];

// Each row: the label, a payload that is not a plain Bash command, and the verdict.
/** @type {Array<[string, string, string]>} */
const PAYLOAD_CASES = [
  ["Edit tool is not matched", '{"tool_name":"Edit","tool_input":{"file_path":"AGENTS.md"}}', "allows"],
  ["Read tool is not matched", '{"tool_name":"Read","tool_input":{"file_path":"package.json"}}', "allows"],
  ["missing command", '{"tool_name":"Bash","tool_input":{}}', "allows"],
  ["empty payload", "{}", "allows"],
];

for (const [label, command, want] of COMMAND_CASES) {
  check(label, () => {
    assertVerdict(bashPayload(command), want);
  });
}

for (const [label, payload, want] of PAYLOAD_CASES) {
  check(label, () => {
    assertVerdict(payload, want);
  });
}

// Verdicts the shell guard gave these payloads, with the exact standard output as a digest. The rows cover jq's reading
// of non-string values, surrogates, documents in sequence, and a sample of generated command shapes.
/** @typedef {{ digest: string, label: string, payload: string, status: number }} Verdict */

/**
 * The verdict rows of the verdict file, checked to carry their fields.
 * @param {unknown} value - the parsed file
 * @returns {Verdict[]} the rows
 */
/** The token the fixture stores in place of the HIPPO launcher path, so no fixture line reads as a bare HIPPO run. */
const HIPPO_PLACEHOLDER = "__HIPPO_BIN__";
/** The launcher path the placeholder stands for, assembled here so the source holds no bare launcher literal. */
const HIPPO_BIN = ["./", "hippo"].join("");

/**
 * The verdict rows of the fixture, with each payload's chunks joined and the launcher placeholder expanded.
 * @param {unknown} value
 * @returns {{ digest: string, label: string, payload: string, status: number }[]}
 */
function verdictRowsOf(value) {
  if (!Array.isArray(value)) {
    throw new TypeError("the verdict file holds no list");
  }
  return value.map((row) => {
    const digest = fieldOf(row, "digest");
    const label = fieldOf(row, "label");
    const chunks = fieldOf(row, "payload");
    const status = fieldOf(row, "status");
    if (
      typeof digest !== "string" ||
      typeof label !== "string" ||
      !Array.isArray(chunks) ||
      !chunks.every((chunk) => typeof chunk === "string") ||
      typeof status !== "number"
    ) {
      throw new TypeError("a verdict row is malformed");
    }
    return { digest, label, payload: chunks.join("").replaceAll(HIPPO_PLACEHOLDER, HIPPO_BIN), status };
  });
}

/** @type {unknown} */
const verdictFile = JSON.parse(readFileSync(new URL("agent-hippo-guard.verdicts.json", import.meta.url), "utf8"));
const VERDICTS = verdictRowsOf(verdictFile);

for (const row of VERDICTS) {
  check(`the shell guard's verdict: ${row.label}`, () => {
    const result = runHippoGuard(row.payload, consumer);
    assert.equal(result.status, row.status);
    assert.equal(createHash("sha256").update(result.stdout).digest("hex"), row.digest);
  });
}

check("a standard input that cannot be read makes the entry refuse with status 2", () => {
  const directory = openSync(scratch, "r");
  try {
    const run = spawnSync(process.execPath, [ENTRY], {
      cwd: consumer,
      encoding: "utf8",
      stdio: [directory, "pipe", "pipe"],
    });
    assert.equal(run.status, FAILED_CLOSED_STATUS);
    assert.equal(run.stdout, "");
    assert.notEqual(run.stderr, "");
  } finally {
    closeSync(directory);
  }
});

check("the camelCase installTest verb is denied, as the shell guard denied it under the system bash", () => {
  assertVerdict(bashPayload("npm installTest"), "denies");
});

check("a consumer's deny carries the correction text the agent reads", () => {
  const stale = runHippoGuard(bashPayload("npm ci"), consumer).stdout;
  const reason = String(hookOutputOf(stale).permissionDecisionReason);
  assert.ok(!reason.includes("already carry their own guard"));
  assert.ok(reason.includes("in a second boundary"));
  assert.ok(reason.includes("'pnpm run <script>'"));
  assert.ok(!reason.includes("'npm run <script>'"));
});

check("a launcher refusal tells the agent to run the program itself", () => {
  const reason = String(
    hookOutputOf(runHippoGuard(bashPayload("git ls-files | xargs npm ci"), consumer).stdout).permissionDecisionReason
  );
  assert.ok(reason.includes("xargs"));
  assert.ok(reason.includes("Run the program itself inside the boundary"));
});

check("a pn refusal names the spelling that was typed", () => {
  const reason = String(
    hookOutputOf(runHippoGuard(bashPayload("pn install"), consumer).stdout).permissionDecisionReason
  );
  assert.ok(reason.startsWith("Repo policy (resource-aware-development): 'pn install' must run"));
});

check("outside any git repository the guard stays silent", () => {
  assertAllows(runHippoGuard(bashPayload("rtk npm install"), scratch));
});

check("a git repository with no ./hippo consumer stays silent", () => {
  const plain = path.join(scratch, "plain");
  initRepository(plain, { ceiling: scratch });
  assertAllows(runHippoGuard(bashPayload("rtk npm install"), plain));
});

check("HIPPO's own source checkout, with an executable ./hippo and no lock, stays silent", () => {
  const source = path.join(scratch, "source");
  initRepository(source, { ceiling: scratch });
  writeFileSync(path.join(source, "hippo"), "#!/bin/sh\n");
  chmodSync(path.join(source, "hippo"), EXECUTABLE);
  assertAllows(runHippoGuard(bashPayload("rtk npm install"), source));
  writeFileSync(path.join(source, "hippo.lock"), "");
  assertDenies(runHippoGuard(bashPayload("rtk npm install"), source));
});

check("a payload with a leading literal cd selects that directory for the consumer check", () => {
  assertDenies(runHippoGuard(bashPayload(`cd ${consumer} && npm ci`), scratch));
});

check("a second cd after the leading one keeps the payload's own directory", () => {
  assertAllows(runHippoGuard(bashPayload(`cd ${consumer} && cd ../x && npm ci`), scratch));
});

check("a payload that is not JSON exits with jq's status and writes no decision", () => {
  const result = runHippoGuard("not json", consumer);
  assert.equal(result.status, JQ_ERROR_STATUS);
  assert.equal(result.stdout, "");
  assert.notEqual(result.stderr, "");
});

check("an empty or blank payload is allowed, as jq read no document from it", () => {
  assertAllows(runHippoGuard("", consumer));
  assertAllows(runHippoGuard("   \n", consumer));
});

check("two documents are read in turn, so the first document's command is judged", () => {
  assertDenies(runHippoGuard(`${bashPayload("npm ci")} {}`, consumer));
});

check("a document that is neither an object nor null exits with jq's status", () => {
  for (const payload of ["[]", "5", '"text"', "true"]) {
    const result = runHippoGuard(payload, consumer);
    assert.equal(result.status, JQ_ERROR_STATUS, payload);
    assert.equal(result.stdout, "", payload);
  }
});

check("the entry writes the deny payload to standard output with status 0", () => {
  const run = spawnSync(process.execPath, [ENTRY], {
    cwd: consumer,
    encoding: "utf8",
    input: bashPayload("npm ci"),
  });
  assertDenies({ status: run.status ?? -1, stdout: run.stdout });
  assert.equal(run.stderr, "");
});

check("the entry allows silently and exits with jq's status on an unreadable payload", () => {
  const allowed = spawnSync(process.execPath, [ENTRY], {
    cwd: consumer,
    encoding: "utf8",
    input: bashPayload("npm run lint"),
  });
  assertAllows({ status: allowed.status ?? -1, stdout: allowed.stdout });
  const broken = spawnSync(process.execPath, [ENTRY], { cwd: consumer, encoding: "utf8", input: "{" });
  assert.equal(broken.status, JQ_ERROR_STATUS);
  assert.equal(broken.stdout, "");
  assert.notEqual(broken.stderr, "");
});

const NOT_A_DIRECTORY = 42;

check("a capital letter outside ASCII in an npm verb is kept as it is, so no npm command matches it", () => {
  assert.equal(npmCommand("instÉll"), "");
  assert.equal(npmCommand("installCi"), "install-ci-test");
});

check("a guard run that fails for a reason other than a payload error is rethrown", () => {
  assert.throws(() => Reflect.apply(runHippoGuard, undefined, [bashPayload("npm ci"), NOT_A_DIRECTORY]), TypeError);
});

await Promise.all(pending);
