// The credential scan's canary: the refusals that stop a scan before any real input is read, and the rethrow of a
// failure that is not a refusal. The scanner is the harness stub, so each run is real code over a fake program.
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { runCanary } from "./credential.mjs";
import { newScope, ScanError } from "./scan.mjs";
import { hostPlatform, isolatedEnv, stubScannerCache, tempDir, TRUFFLEHOG_VERSION } from "./test-harness.mjs";

/**
 * A scan context over the stub scanner of a fresh cache, with the given reader seams.
 * @param {string} base
 * @param {Record<string, <T>(items: readonly T[]) => readonly T[]>} [readers]
 * @returns {import("./credential.mjs").ScanContext}
 */
function scanContext(base, readers = {}) {
  const cache = stubScannerCache(path.join(base, "cache"));
  return {
    inputs: [],
    ledger: { path: path.join(base, "unused-ledger") },
    scanner: path.join(cache, "trufflehog", TRUFFLEHOG_VERSION, hostPlatform(), "trufflehog"),
    scope: newScope({ cwd: base, env: isolatedEnv(), readers }),
    terms: [],
  };
}

await test("a canary whose directory cannot be created refuses before any scan runs", async (t) => {
  const base = tempDir(t);
  const context = scanContext(base);
  await assert.rejects(
    runCanary(context, path.join(base, "absent")),
    (caught) => caught instanceof ScanError && caught.message === "cannot create the canary directory"
  );
});

await test("a canary that cannot be written refuses before any scan, and the mock is restored", async (t) => {
  const base = tempDir(t);
  const context = scanContext(base);
  const injected = t.mock.method(fs, "writeFileSync", () => {
    throw new Error("injected write failure");
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      runCanary(context, base),
      (caught) => caught instanceof ScanError && caught.message === "cannot write the inert canary"
    );
  } finally {
    injected.mock.restore();
    syncBuiltinESMExports();
  }
});

await test("an unexpected failure inside the canary scan is rethrown, never taken for a refusal", async (t) => {
  const base = tempDir(t);
  const context = scanContext(base, {
    scannerRecords: () => {
      throw new TypeError("injected reader failure");
    },
  });
  await assert.rejects(
    runCanary(context, base),
    (caught) => caught instanceof TypeError && caught.message === "injected reader failure"
  );
});
