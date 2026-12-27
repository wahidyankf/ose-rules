import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runGenerateLocalAdapters, stopRun } from "./generate-local-adapters.mjs";

const work = mkdtempSync(path.join(os.tmpdir(), "generate-unit-"));
const MANUAL =
  "./hippo run --class ephemeral --resource-tier standard --disk-path . -- ./rhino harness adapters generate --local";
const ONE_SECOND = 1;
const BOUND_SECONDS = 30;
const INTERRUPT_DELAY_MS = 300;
const QUICK_LIMIT_MS = 10_000;
const EXIT_CODE = 3;
const MODE_EXECUTABLE = 0o755;
const HIPPO_SESSION = { HIPPO_SESSION: "x" };
let counter = 0;

process.on("exit", () => {
  rmSync(work, { force: true, recursive: true });
});

/**
 * A fixture root with a rhino stub and a hippo stub, whose bodies are the given shell text.
 * @param {string} rhinoBody
 * @param {string} [hippoBody]
 * @returns {string}
 */
function fixture(rhinoBody, hippoBody = "exit 0") {
  counter += 1;
  const root = path.join(work, `root-${counter}`);
  mkdirSync(root, { recursive: true });
  /** @type {Array<[string, string]>} */
  const files = [
    ["rhino", rhinoBody],
    ["hippo", hippoBody],
  ];
  for (const [name, body] of files) {
    writeFileSync(path.join(root, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path.join(root, name), MODE_EXECUTABLE);
  }
  return root;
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

await test("stopping a run with no process id signals nothing, and returns once the grace period ends", async () => {
  /** @type {Promise<number>} */
  const neverEnds = new Promise((resolve) => {
    process.nextTick(resolve, 0);
  });
  const child = spawn(path.join(work, "no-such-program"), [], { stdio: "ignore" });
  child.once("error", (error) => {
    assert.ok(error instanceof Error);
  });
  const started = Date.now();
  await stopRun({ child, ended: neverEnds }, 0);
  assert.ok(Date.now() - started < QUICK_LIMIT_MS);
});

await test("CI runs nothing and returns 0", async () => {
  const seen = recorder();
  assert.equal(
    await runGenerateLocalAdapters({ env: { CI: "true" }, io: seen.io, root: path.join(work, "absent") }),
    0
  );
  assert.deepEqual(seen.err, []);
});

await test("a checkout that cannot start its run warns once with the manual command", async () => {
  const seen = recorder();
  assert.equal(await runGenerateLocalAdapters({ env: HIPPO_SESSION, io: seen.io, root: path.join(work, "absent") }), 0);
  assert.equal(seen.err.length, ONE_SECOND);
  assert.ok(seen.err[0]?.includes("(generation failed)"));
  assert.ok(seen.err[0]?.includes(`run: ${MANUAL}`));
});

await test("a run that generates is silent, and inside a boundary it runs the generator directly", async () => {
  const seen = recorder();
  assert.equal(await runGenerateLocalAdapters({ env: HIPPO_SESSION, io: seen.io, root: fixture("exit 0") }), 0);
  assert.deepEqual(seen.err, []);
  assert.deepEqual(seen.out, []);
});

await test("a run that exits non-zero, or ends by a signal, is a failed generation", async () => {
  const bodies = [`exit ${EXIT_CODE}`, "kill -9 $$"];
  const results = await Promise.all(
    bodies.map(async (body) => {
      const seen = recorder();
      const status = await runGenerateLocalAdapters({ env: HIPPO_SESSION, io: seen.io, root: fixture(body) });
      return { body, seen, status };
    })
  );
  for (const { body, seen, status } of results) {
    assert.equal(status, 0, body);
    assert.equal(seen.err.length, ONE_SECOND, body);
    assert.ok(seen.err[0]?.includes("(generation failed)"), body);
  }
});

await test("a run still going at the bound is stopped and reported as given up", async () => {
  const seen = recorder();
  const started = Date.now();
  assert.equal(
    await runGenerateLocalAdapters({
      bound: ONE_SECOND,
      env: HIPPO_SESSION,
      grace: ONE_SECOND,
      io: seen.io,
      root: fixture("sleep 30"),
    }),
    0
  );
  assert.ok(Date.now() - started < QUICK_LIMIT_MS);
  assert.equal(seen.err.length, ONE_SECOND);
  assert.ok(seen.err[0]?.includes(`(gave up after ${ONE_SECOND}s)`));
});

await test("a stop signal while the run is going stops it and reports the interruption", async () => {
  const seen = recorder();
  const pending = runGenerateLocalAdapters({
    bound: BOUND_SECONDS,
    env: HIPPO_SESSION,
    grace: ONE_SECOND,
    io: seen.io,
    root: fixture("sleep 30"),
  });
  setTimeout(() => {
    process.kill(process.pid, "SIGTERM");
  }, INTERRUPT_DELAY_MS);
  assert.equal(await pending, 0);
  assert.equal(seen.err.length, ONE_SECOND);
  assert.ok(seen.err[0]?.includes("(interrupted)"));
});

await test("with no options it uses the process environment, the standard streams, and the default bound", async () => {
  const root = fixture("exit 0", "exit 0");
  const saved = process.env.HIPPO_SESSION;
  process.env.HIPPO_SESSION = "x";
  try {
    assert.equal(await runGenerateLocalAdapters({ root }), 0);
  } finally {
    if (saved === undefined) {
      delete process.env.HIPPO_SESSION;
    } else {
      process.env.HIPPO_SESSION = saved;
    }
  }
});

await test("outside a boundary the run goes through the HIPPO wrapper at the checkout root", async () => {
  const seen = recorder();
  assert.equal(
    await runGenerateLocalAdapters({ env: {}, io: seen.io, root: fixture("exit 0", `exit ${EXIT_CODE}`) }),
    0
  );
  assert.equal(seen.err.length, ONE_SECOND);
  assert.ok(seen.err[0]?.includes("(generation failed)"));
});
