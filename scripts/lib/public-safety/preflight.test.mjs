// The leaf's run: its working directory, its ledger, and the refusals and verdicts that come from each stage.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { runPreflight } from "./preflight.mjs";
import { newScope } from "./scan.mjs";
import { isolatedEnv, pathWith, stubScannerCache, tempDir, writeStandIn } from "./test-harness.mjs";

const EXIT_BLOCKED = 1;
const EXIT_SCAN_ERROR = 2;
const TERM = "zz-preflight-private-term";

/**
 * A leaf run over a directory the test owns, with its own cache and temporary directory, and captured output.
 * @typedef {Record<string, <T>(items: readonly T[]) => readonly T[]>} ReaderSet
 */

/**
 * @param {string} dir
 * @param {string[]} argv
 * @param {{ env?: Record<string, string | undefined>, readers?: ReaderSet }} [options]
 * @returns {Promise<{ err: string, out: string, status: number }>}
 */
async function leafRun(dir, argv, options = {}) {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  const scope = newScope({
    cwd: dir,
    env: isolatedEnv({
      PUBLIC_SAFETY_CACHE: path.join(dir, "cache"),
      TMPDIR: path.join(dir, "tmp"),
      ...options.env,
    }),
    readers: options.readers ?? {},
    sinks: {
      err: (text) => {
        err.push(text);
      },
      out: (bytes) => {
        out.push(bytes.toString("latin1"));
      },
    },
  });
  const status = await runPreflight(argv, { defaultTerms: path.join(dir, "terms.txt"), scope });
  return { err: err.join(""), out: out.join(""), status };
}

/**
 * A directory with a term set holding the test term, a file holding the term, a cache, and a temporary directory.
 * @param {import("node:test").TestContext} t
 * @returns {string}
 */
function leafFixture(t) {
  const dir = tempDir(t);
  mkdirSync(path.join(dir, "tmp"));
  stubScannerCache(path.join(dir, "cache"));
  writeFileSync(path.join(dir, "terms.txt"), `maintainer-path\tliteral\t${TERM}\n`);
  writeFileSync(path.join(dir, "held.md"), `notes about ${TERM}\n`);
  return dir;
}

await test("a run whose temporary directory cannot be created refuses before it reads anything", async (t) => {
  const dir = leafFixture(t);
  const run = await leafRun(dir, ["--surface", "baseline", "--text", "ordinary"], {
    env: { TMPDIR: path.join(dir, "absent") },
  });
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.equal(run.err, "[public-safety] blocked scan-error cannot create a working directory\n");
  assert.equal(run.out, "");
});

await test("a ledger that cannot be sorted in place is still counted, so the term is still a block", async (t) => {
  const dir = leafFixture(t);
  const bin = path.join(dir, "bin");
  writeStandIn(bin, "sort", [`case "$*" in *findings.txt*) chmod 0444 "\${@: -1}" ;; esac`]);
  const run = await leafRun(dir, ["--surface", "baseline", "--file", "held.md"], { env: { PATH: pathWith(bin) } });
  assert.equal(run.status, EXIT_BLOCKED);
  assert.match(run.err, /baseline: blocked, 1 finding\(s\)/u);
  assert.match(run.out, /finding maintainer-path held\.md:1/u);
});

await test("an error the run does not expect is refused as a scan error that names no value", async (t) => {
  const dir = leafFixture(t);
  const run = await leafRun(dir, ["--surface", "baseline", "--file", "held.md"], {
    readers: {
      screenTerms: () => {
        throw new TypeError("injected term loop failure");
      },
    },
  });
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.equal(run.err, "[public-safety] blocked scan-error the scan failed unexpectedly\n");
  assert.ok(!run.err.includes(TERM));
});
