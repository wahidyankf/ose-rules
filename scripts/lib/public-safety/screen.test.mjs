// Term screening of paths: a path that holds a term is named as a blocked path, and a non-ASCII path with the term is
// still screened and blocked.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { runPreflight } from "./preflight.mjs";
import { newScope } from "./scan.mjs";
import { isolatedEnv, stubScannerCache, tempDir } from "./test-harness.mjs";

const EXIT_BLOCKED = 1;
const TERM = "zz-screen-private-term";

/**
 * A leaf run over a directory the test owns, with the captured ledger output.
 * @param {string} dir
 * @param {string[]} argv
 * @returns {Promise<{ out: string, status: number }>}
 */
async function screenRun(dir, argv) {
  /** @type {string[]} */
  const out = [];
  const scope = newScope({
    cwd: dir,
    env: isolatedEnv({ PUBLIC_SAFETY_CACHE: path.join(dir, "cache"), TMPDIR: path.join(dir, "tmp") }),
    sinks: {
      err: () => {
        // The verdict line is not under test here; the ledger lines are.
      },
      out: (bytes) => {
        out.push(bytes.toString("latin1"));
      },
    },
  });
  const status = await runPreflight(argv, { defaultTerms: path.join(dir, "terms.txt"), scope });
  return { out: out.join(""), status };
}

/**
 * A directory with a term set, a cache, a temporary directory, and the given files.
 * @param {import("node:test").TestContext} t
 * @param {Record<string, string>} files
 * @returns {string}
 */
function screenFixture(t, files) {
  const dir = tempDir(t);
  mkdirSync(path.join(dir, "tmp"));
  stubScannerCache(path.join(dir, "cache"));
  writeFileSync(path.join(dir, "terms.txt"), `maintainer-path\tliteral\t${TERM}\n`);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

await test("a path that holds the term is named as a blocked path, and its own name is never printed", async (t) => {
  const name = `${TERM}.md`;
  const dir = screenFixture(t, { [name]: `content with ${TERM}\n` });
  const run = await screenRun(dir, ["--surface", "baseline", "--terms", path.join(dir, "terms.txt"), "--file", name]);
  assert.equal(run.status, EXIT_BLOCKED);
  assert.match(run.out, /finding maintainer-path <blocked-path>:1/u);
  assert.ok(!run.out.includes(TERM));
});

await test("a non-ASCII path that holds the term is still screened and blocked", async (t) => {
  const name = "café-notes.md";
  const dir = screenFixture(t, { [name]: `content with ${TERM}\n` });
  const run = await screenRun(dir, ["--surface", "baseline", "--terms", path.join(dir, "terms.txt"), "--file", name]);
  assert.equal(run.status, EXIT_BLOCKED);
  assert.match(run.out, /finding maintainer-path/u);
});
