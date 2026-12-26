import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

await test("the wrapper runs the entry under the Node on PATH and passes its arguments through", () => {
  const run = spawnSync("/bin/bash", [WRAPPER, probe, "one", "two"], {
    encoding: "utf8",
    env: { HOME: home, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` },
  });
  assert.equal(run.stdout, '["one","two"]');
  assert.equal(run.status, EXIT_PROBE, run.stderr);
});

await test("a host with no Node fails closed with exit 1 and a reason", () => {
  const run = spawnSync("/bin/bash", [WRAPPER, probe], {
    encoding: "utf8",
    env: { HOME: home, PATH: emptyPath },
  });
  assert.equal(run.status, EXIT_NO_NODE);
  assert.ok(run.stderr.includes("Repository policy requires Node on PATH"), run.stderr);
});

rmSync(dir, { force: true, recursive: true });
