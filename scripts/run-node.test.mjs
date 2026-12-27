import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const WRAPPER = path.join(root, "scripts/run-node.sh");
const EXIT_PROBE = 7;
const EXIT_NO_NODE = 1;
const dir = mkdtempSync(path.join(os.tmpdir(), "run-node-"));
const probe = path.join(dir, "probe.mjs");
writeFileSync(
  probe,
  `process.stdout.write(JSON.stringify(process.argv.slice(2)));\nprocess.exitCode = ${EXIT_PROBE};\n`
);
const home = path.join(dir, "home");
mkdirSync(home);
const emptyPath = path.join(dir, "empty");
mkdirSync(emptyPath);
const ABSENT_CANDIDATES = ["/opt/homebrew/bin/node", "/usr/local/bin/node"];

/**
 * Writes a copy of the wrapper whose absolute Node candidates point inside the scratch directory, where nothing exists.
 * A runner or a Mac may keep Node at those paths, and a no-Node case must not find it there. Only those candidate paths
 * change, and the test fails when a candidate is not in the wrapper exactly once, so the copy cannot drift from it.
 * @param {string} directory
 * @returns {string} the path of the copy
 */
function absentNodeWrapper(directory) {
  let text = readFileSync(WRAPPER, "utf8");
  const absent = path.join(directory, "absent");
  mkdirSync(absent);
  for (const candidate of ABSENT_CANDIDATES) {
    assert.equal(text.split(candidate).length - 1, 1, `${candidate} is not one candidate of the wrapper`);
    text = text.replace(candidate, path.join(absent, candidate.split("/").filter(Boolean).join("-")));
  }
  const copy = path.join(directory, "run-node-without-host-nodes.sh");
  writeFileSync(copy, text);
  return copy;
}
const ABSENT_WRAPPER = absentNodeWrapper(dir);

await test("the wrapper runs the entry under the Node on PATH and passes its arguments through", () => {
  const run = spawnSync("/bin/bash", [WRAPPER, probe, "one", "two"], {
    encoding: "utf8",
    env: { HOME: home, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` },
  });
  assert.equal(run.stdout, '["one","two"]');
  assert.equal(run.status, EXIT_PROBE, run.stderr);
});

await test("a host with no Node fails closed with exit 1 and a reason", () => {
  const run = spawnSync("/bin/bash", [ABSENT_WRAPPER, probe], {
    encoding: "utf8",
    env: { HOME: home, PATH: emptyPath },
  });
  assert.equal(run.status, EXIT_NO_NODE);
  assert.ok(run.stderr.includes("Repository policy requires Node on PATH"), run.stderr);
});

const HARNESS_HOOK = "--harness-hook";
const EXIT_BLOCKING = 2;
const REGISTRATIONS = [".claude/settings.json", ".codex/hooks.json", ".commandcode/settings.json", ".muse/hooks.json"];
const WRAPPER_PATH = "scripts/run-node.sh";
const BLOCKING_EVENT = "PreToolUse";

/**
 * The shell commands a harness registration runs through the Node wrapper, each with the hook event that runs it.
 * @param {unknown} value
 * @param {string} event
 * @param {{ event: string, command: string }[]} [found]
 * @returns {{ event: string, command: string }[]}
 */
function wrapperCommands(value, event = "", found = []) {
  if (Array.isArray(value)) {
    for (const item of value) {
      wrapperCommands(item, event, found);
    }
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "command" && typeof item === "string" && item.includes(WRAPPER_PATH)) {
        found.push({ command: item, event });
      } else {
        wrapperCommands(item, /^[A-Z]/u.test(key) ? key : event, found);
      }
    }
  }
  return found;
}

await test("a harness hook consumes its flag, and the entry still receives its arguments", () => {
  const run = spawnSync("/bin/bash", [WRAPPER, HARNESS_HOOK, probe, "one", "two"], {
    encoding: "utf8",
    env: { HOME: home, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` },
  });
  assert.equal(run.stdout, '["one","two"]');
  assert.equal(run.status, EXIT_PROBE, run.stderr);
});

await test("a harness hook with no Node exits 2, the status a harness reads as blocking, and says why", () => {
  const run = spawnSync("/bin/bash", [ABSENT_WRAPPER, HARNESS_HOOK, probe], {
    encoding: "utf8",
    env: { HOME: home, PATH: emptyPath },
  });
  assert.equal(run.status, EXIT_BLOCKING);
  assert.ok(run.stderr.includes("Repository policy requires Node on PATH"), run.stderr);
});

await test("a PreToolUse guard exits 2 when Node is missing, and every other hook exits 1, never 2", () => {
  const bin = path.join(dir, "bin-without-node");
  mkdirSync(bin);
  symlinkSync("/bin/bash", path.join(bin, "bash"));
  const hooks = REGISTRATIONS.flatMap((relative) => {
    const found = wrapperCommands(JSON.parse(readFileSync(path.join(root, relative), "utf8")));
    assert.ok(found.length > 0, `${relative} registers no run-node hook`);
    return found;
  });
  assert.ok(
    hooks.some((hook) => hook.event === BLOCKING_EVENT),
    "no PreToolUse guard reaches run-node"
  );
  for (const { event, command } of hooks) {
    const expanded = command
      .replaceAll("$CLAUDE_PROJECT_DIR", root)
      .replaceAll("$(git rev-parse --show-toplevel)", root)
      .replaceAll(`${root}/${WRAPPER_PATH}`, ABSENT_WRAPPER);
    assert.ok(!expanded.includes("$"), `an unexpanded variable remains in ${command}`);
    assert.ok(!expanded.includes(WRAPPER_PATH), `the registration's wrapper was not replaced in ${command}`);
    const expected = event === BLOCKING_EVENT ? EXIT_BLOCKING : EXIT_NO_NODE;
    const run = spawnSync("/bin/sh", ["-c", expanded], { encoding: "utf8", env: { HOME: home, PATH: bin } });
    assert.equal(run.status, expected, `${event}: ${expanded}: ${run.stderr}`);
    assert.ok(run.stderr.includes("Repository policy requires Node on PATH"), run.stderr);
  }
});

rmSync(dir, { force: true, recursive: true });
