import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  CHILD_TIMEOUT_MS,
  ENTRIES,
  installRedStub,
  isolatedEnv,
  LOCAL_GIT_VARIABLES,
  realProgram,
  runGate,
  runLeaf,
  runNode,
  STAND_IN_DEPTH_LIMIT,
  standInText,
  tempDir,
} from "./public-safety-test-harness.mjs";

const SAVED = { gate: ENTRIES.gate, leaf: ENTRIES.leaf };
const CHILD_EXIT_STATUS = 3;
const STAND_IN_REFUSED = 99;

/**
 * Restores the entries a test may have replaced, so no test leaves the next one pointed at a stub.
 */
function restoreEntries() {
  ENTRIES.gate = SAVED.gate;
  ENTRIES.leaf = SAVED.leaf;
}

await test("the child timeout is a positive bound, and the local Git variables are listed by Git", () => {
  assert.ok(Number.isInteger(CHILD_TIMEOUT_MS));
  const listed = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" })
    .split("\n")
    .filter((name) => name !== "");
  assert.deepEqual([...LOCAL_GIT_VARIABLES].toSorted(), listed.toSorted());
});

await test("realProgram returns the absolute path of the program on PATH, and refuses a name that is not there", () => {
  const savedPath = process.env.PATH;
  Reflect.deleteProperty(process.env, "PATH");
  try {
    assert.throws(() => realProgram("node"), /is not on PATH/u);
  } finally {
    process.env.PATH = savedPath;
  }
  const found = realProgram("node");
  assert.ok(path.isAbsolute(found));
  assert.throws(() => realProgram("no-such-program-public-safety"), /is not on PATH/u);
});

await test("realProgram skips a shim directory and a non-executable name", (t) => {
  const dir = tempDir(t);
  const shims = path.join(dir, "shims");
  const real = path.join(dir, "real");
  mkdirSync(shims);
  mkdirSync(real);
  writeFileSync(path.join(shims, "fake-tool"), "#!/usr/bin/env bash\n", { mode: 0o755 });
  writeFileSync(path.join(real, "fake-tool"), "#!/usr/bin/env bash\n", { mode: 0o755 });
  writeFileSync(path.join(real, "plain"), "not executable\n", { mode: 0o644 });
  const saved = process.env.PATH;
  try {
    process.env.PATH = [shims, path.join(dir, "missing"), real].join(path.delimiter);
    assert.equal(realProgram("fake-tool"), path.join(real, "fake-tool"));
    assert.throws(() => realProgram("plain"), /is not on PATH/u);
  } finally {
    process.env.PATH = saved;
  }
});

await test("isolatedEnv removes the local Git variables, reads no Git configuration, and drops undefined values", () => {
  const local = [...LOCAL_GIT_VARIABLES][0] ?? "GIT_DIR";
  const saved = process.env[local];
  try {
    process.env[local] = "/nowhere";
    const env = isolatedEnv({ DROP: undefined, KEEP: "yes" });
    assert.equal(env[local], undefined);
    assert.equal(env.GIT_CONFIG_GLOBAL, os.devNull);
    assert.equal(env.GIT_CONFIG_NOSYSTEM, "1");
    assert.equal(env.GIT_CONFIG_SYSTEM, os.devNull);
    assert.equal(env.KEEP, "yes");
    assert.ok(!("DROP" in env));
  } finally {
    if (saved === undefined) {
      Reflect.deleteProperty(process.env, local);
    } else {
      process.env[local] = saved;
    }
  }
});

await test("tempDir makes a directory that exists during the test and is removed after it", async (t) => {
  let dir = "";
  await t.test("inner", (inner) => {
    dir = tempDir(inner);
    writeFileSync(path.join(dir, "marker"), "x");
  });
  assert.ok(dir !== "");
  assert.throws(() => execFileSync("test", ["-e", dir]));
});

await test("runNode returns the status and both streams merged, and a missing entry is not a pass", (t) => {
  const dir = tempDir(t);
  const child = path.join(dir, "child.mjs");
  writeFileSync(child, "process.stdout.write('out'); process.stderr.write('err'); process.exit(3);\n");
  const ok = runNode(child, []);
  assert.equal(ok.status, CHILD_EXIT_STATUS);
  assert.equal(ok.text, "outerr");
  const missing = runNode(path.join(os.tmpdir(), "no-such-entry-public-safety.mjs"), []);
  assert.notEqual(missing.status, 0);
});

await test("runLeaf and runGate run their entries, and runGate removes the variables it is told to unset", (t) => {
  const dir = tempDir(t);
  const entry = path.join(dir, "scripts");
  mkdirSync(entry);
  writeFileSync(
    path.join(entry, "check-public-safety.mjs"),
    "process.stdout.write(String(process.env.KEEP_ME ?? 'absent') + ' ' + String(process.env.DROP_ME ?? 'absent'));\n"
  );
  const gated = runGate(dir, { DROP_ME: "dropped", KEEP_ME: "kept" }, ["DROP_ME"]);
  assert.equal(gated.status, 0);
  assert.equal(gated.text, "kept absent");
  assert.equal(runGate(dir).text, "absent absent");
  ENTRIES.leaf = path.join(dir, "leaf.mjs");
  writeFileSync(ENTRIES.leaf, "process.stdout.write(process.argv.slice(2).join(' '));\n");
  assert.equal(runLeaf(["--surface", "commit"]).text, "--surface commit");
  restoreEntries();
});

await test("standInText puts the depth guard after the shebang and keeps the body", () => {
  const text = standInText(["#!/usr/bin/env bash", "set -euo pipefail", "echo body"]);
  const lines = text.split("\n");
  assert.equal(lines[0], "#!/usr/bin/env bash");
  assert.equal(lines[1], `depth=$(( \${PUBLIC_SAFETY_STAND_IN_DEPTH:-0} + 1 ))`);
  assert.equal(lines[2], `(( depth <= ${STAND_IN_DEPTH_LIMIT} )) || exit 99`);
  assert.ok(lines.includes("set -euo pipefail"));
  assert.ok(lines.includes("echo body"));
});

await test("a stand-in refuses past the depth limit and runs within it", (t) => {
  const dir = tempDir(t);
  const stand = path.join(dir, "stand");
  writeFileSync(stand, standInText(["echo ran"]), { mode: 0o755 });
  const within = spawnSync(stand, [], { encoding: "utf8", env: { ...process.env, PUBLIC_SAFETY_STAND_IN_DEPTH: "2" } });
  assert.equal(within.status, 0);
  assert.equal(within.stdout, "ran\n");
  const beyond = spawnSync(stand, [], { encoding: "utf8", env: { ...process.env, PUBLIC_SAFETY_STAND_IN_DEPTH: "3" } });
  assert.equal(beyond.status, STAND_IN_REFUSED);
  assert.equal(beyond.stdout, "");
});

await test("installRedStub points both entries at a stub that reports clean and removes its directory on exit", (t) => {
  const stub = installRedStub();
  t.after(restoreEntries);
  assert.equal(ENTRIES.gate, stub);
  assert.equal(ENTRIES.leaf, stub);
  const run = runLeaf(["--surface", "pull-request"]);
  assert.equal(run.status, 0);
  assert.equal(run.text, "pull-request: clean\n");
  assert.equal(runLeaf([]).text, "stub: clean\n");
});
