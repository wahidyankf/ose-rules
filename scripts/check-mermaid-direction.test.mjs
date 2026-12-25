import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, copyFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const CHECKER = "scripts/check-mermaid-direction.mjs";

/**
 * A fence whose body is a Mermaid diagram.
 * @param {string} body
 * @param {string} [fence]
 * @returns {string}
 */
const mermaid = (body, fence = "```") => `${fence}mermaid\n${body}\n${fence}\n`;

/**
 * Runs the checker over a fixture repository holding the given tracked files, and returns its result.
 * @param {Record<string, string>} files
 * @param {Record<string, string>} [untracked] - files on disk that Git does not track
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
function runOver(files, untracked = {}) {
  const fixture = mkdtempSync(path.join(os.tmpdir(), "mermaid-direction-"));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
    Object.assign(env, {
      GIT_CEILING_DIRECTORIES: path.dirname(fixture),
      GIT_CONFIG_GLOBAL: os.devNull,
      GIT_CONFIG_SYSTEM: os.devNull,
    });
    mkdirSync(path.join(fixture, "scripts"));
    copyFileSync(path.join(root, CHECKER), path.join(fixture, CHECKER));
    for (const [name, text] of Object.entries({ ...files, ...untracked })) {
      mkdirSync(path.dirname(path.join(fixture, name)), { recursive: true });
      writeFileSync(path.join(fixture, name), text);
    }
    execFileSync("git", ["init", "--quiet", fixture], { env });
    execFileSync("git", ["add", "--", ...Object.keys(files)], { cwd: fixture, env });
    const run = spawnSync(process.execPath, [CHECKER], { cwd: fixture, encoding: "utf8", env });
    return { status: run.status, stderr: run.stderr, stdout: run.stdout };
  } finally {
    rmSync(fixture, { force: true, recursive: true });
  }
}

/**
 * @param {string} body
 * @returns {number | null} the exit status for one tracked document holding that body
 */
const statusOf = (body) => runOver({ "doc.md": body }).status;

await test("a top-down flowchart, graph, or other diagram type passes", () => {
  assert.equal(statusOf(mermaid("flowchart TD\n  A --> B")), 0);
  assert.equal(statusOf(mermaid("graph TD\n  A --> B")), 0);
  assert.equal(statusOf(mermaid("sequenceDiagram\n  Alice->>Bob: hi")), 0);
  assert.equal(statusOf(mermaid("stateDiagram-v2\n  direction TD\n  [*] --> A")), 0);
  assert.equal(statusOf(mermaid("flowchart TD\n  subgraph one\n    direction TD\n    A --> B\n  end")), 0);
});

await test("a flowchart or graph that sets a horizontal or bottom-up direction fails", () => {
  for (const header of ["flowchart LR", "flowchart RL", "flowchart BT", "graph LR", "graph RL", "graph BT"]) {
    const result = runOver({ "doc.md": mermaid(`${header}\n  A --> B`) });
    assert.equal(result.status, 1, header);
    assert.match(result.stdout + result.stderr, /doc\.md:2:/u, header);
  }
});

await test("TB is refused, because the convention declares TD", () => {
  assert.equal(statusOf(mermaid("flowchart TB\n  A --> B")), 1);
});

await test("a flowchart or graph with no direction fails", () => {
  assert.equal(statusOf(mermaid("flowchart\n  A --> B")), 1);
  assert.equal(statusOf(mermaid("graph\n  A --> B")), 1);
});

await test("a direction line inside any diagram type fails unless it is TD", () => {
  assert.equal(statusOf(mermaid("stateDiagram-v2\n  direction LR\n  [*] --> A")), 1);
  assert.equal(statusOf(mermaid("flowchart TD\n  subgraph one\n    direction RL\n    A --> B\n  end")), 1);
  assert.equal(statusOf(mermaid("flowchart TD\n  subgraph one\n    direction BT\n    A --> B\n  end")), 1);
});

await test("a diagram behind a tilde fence is checked", () => {
  assert.equal(statusOf(mermaid("flowchart LR\n  A --> B", "~~~")), 1);
});

await test("a fence with a longer backtick run is checked", () => {
  assert.equal(statusOf(mermaid("flowchart LR\n  A --> B", "````")), 1);
});

await test("an indented fence is checked", () => {
  const indented = mermaid("flowchart LR\n  A --> B").replaceAll(/^/gmu, "  ");
  assert.equal(statusOf(indented), 1);
});

await test("a fence that is not Mermaid is ignored, even when it names a horizontal direction", () => {
  assert.equal(statusOf("```text\nflowchart LR\n```\n"), 0);
  assert.equal(statusOf("```bash\necho 'direction LR'\n```\n"), 0);
});

await test("a fixture under specs/fixtures is skipped", () => {
  const result = runOver({ "specs/fixtures/doc.md": mermaid("flowchart LR\n  A --> B") });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

await test("only tracked files are read", () => {
  const result = runOver(
    { "tracked.md": mermaid("flowchart TD\n  A --> B") },
    { "ignored.md": mermaid("flowchart LR\n  A --> B") }
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

await test("the finding names the line of the bad diagram when a document has two", () => {
  const body = `${mermaid("flowchart TD\n  A --> B")}\ntext\n\n${mermaid("flowchart LR\n  C --> D")}`;
  const result = runOver({ "doc.md": body });
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /doc\.md:9:/u);
});

await test("the repository's own documents pass", () => {
  const result = spawnSync(process.execPath, [CHECKER], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
