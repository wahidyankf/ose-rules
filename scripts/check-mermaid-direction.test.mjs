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

// Shapes that hide a horizontal header from the check, and their close relatives. A refused diagram must be reported
// on the line that holds the given text.
/**
 * Asserts that the checker refuses a document and names the line that holds the given text.
 * @param {string} body
 * @param {string} text - a text the finding's line must contain
 * @returns {void}
 */
const refusedAt = (body, text) => {
  const result = runOver({ "doc.md": body });
  const line = body.split("\n").findIndex((candidate) => candidate.includes(text)) + 1;
  assert.ok(line > 0, `no line holds ${text}`);
  assert.equal(result.status, 1, body + result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, new RegExp(`doc\\.md:${line}:`, "u"), body);
};

/**
 * Asserts that the checker accepts a document.
 * @param {string} body
 * @returns {void}
 */
const passes = (body) => assert.equal(statusOf(body), 0, body);

await test("a fence that opens on a list marker line is checked", () => {
  refusedAt("- ```mermaid\n  flowchart LR\n  A --> B\n  ```\n", "flowchart LR");
});

await test("front matter in an indented list-item fence is read, so its header is checked", () => {
  refusedAt(
    "- step\n\n  ```mermaid\n  ---\n  title: sample\n  ---\n  flowchart LR\n    A --> B\n  ```\n",
    "flowchart LR"
  );
});

await test("front matter at the column of its fence is read, so its header is checked", () => {
  refusedAt(mermaid("---\ntitle: sample\n---\nflowchart LR\n  A --> B"), "flowchart LR");
});

await test("front matter that never closes is refused, because the header cannot be read", () => {
  refusedAt(mermaid("---\ntitle: sample\nflowchart LR\n  A --> B"), "---");
});

await test("a multi-line %%{init} directive before the header is skipped, so the header is still read", () => {
  refusedAt(mermaid('%%{init: {\n  "theme": "base"\n}}%%\nflowchart LR\n  A --> B'), "flowchart LR");
  passes(mermaid('%%{init: {\n  "theme": "base"\n}}%%\nflowchart TD\n  A --> B'));
});

await test("a directive on the same line as the header does not hide the header", () => {
  refusedAt(mermaid('%%{init: {"theme": "base"}}%% flowchart LR\n  A --> B'), "flowchart LR");
  refusedAt(mermaid('flowchart LR %%{init: {"theme": "base"}}%%\n  A --> B'), "flowchart LR");
  passes(mermaid('%%{init: {"theme": "base"}}%% flowchart TD\n  A --> B'));
});

await test("front matter followed by a multi-line directive still reaches the header", () => {
  refusedAt(
    mermaid('---\ntitle: sample\n---\n%%{init: {\n  "theme": "base"\n}}%%\nflowchart LR\n  A --> B'),
    "flowchart LR"
  );
});

await test("a multi-line directive that never closes is refused, because the header after it cannot be read", () => {
  refusedAt(mermaid('%%{init: {\n  "theme": "base"\nflowchart LR\n  A --> B'), "%%{init");
});

await test("a blockquoted fence is checked, at any quote depth, inside a list item, and with tildes", () => {
  refusedAt("> ```mermaid\n> flowchart LR\n>   A --> B\n> ```\n", "flowchart LR");
  refusedAt("> > ```mermaid\n> > flowchart LR\n> >   A --> B\n> > ```\n", "flowchart LR");
  refusedAt("- > ```mermaid\n  > flowchart LR\n  >   A --> B\n  > ```\n", "flowchart LR");
  refusedAt("- item\n\n  > ```mermaid\n  > flowchart LR\n  > ```\n", "flowchart LR");
  refusedAt("> ~~~mermaid\n> flowchart LR\n> ~~~\n", "flowchart LR");
});

await test("a direction line inside a blockquoted diagram fails, at any quote depth", () => {
  refusedAt("> ```mermaid\n> stateDiagram-v2\n>   direction LR\n>   [*] --> A\n> ```\n", "direction LR");
  refusedAt(
    "> > ```mermaid\n> > flowchart TD\n> >   subgraph one\n> >     direction RL\n> >   end\n> > ```\n",
    "direction RL"
  );
  passes("> ```mermaid\n> stateDiagram-v2\n>   direction TD\n>   [*] --> A\n> ```\n");
});

await test("a rankDir set by front matter or by a directive fails unless it is TD", () => {
  refusedAt(mermaid("---\nconfig:\n  flowchart:\n    rankDir: LR\n---\nflowchart TD\n  A --> B"), "rankDir");
  refusedAt(mermaid('%%{init: {"flowchart": {"rankDir": "LR"}}}%%\nflowchart TD\n  A --> B'), "rankDir");
  passes(mermaid('%%{init: {"flowchart": {"rankDir": "TD"}}}%%\nflowchart TD\n  A --> B'));
});

await test("a flowchart-elk header is read as its own keyword", () => {
  passes(mermaid("flowchart-elk TD\n  A --> B"));
  refusedAt(mermaid("flowchart-elk LR\n  A --> B"), "flowchart-elk LR");
});

await test("a diagram quoted inside an outer non-Mermaid fence is not checked, plain or blockquoted", () => {
  passes("```md\n> ```mermaid\n> flowchart LR\n> ```\n```\n");
  passes("> ```md\n> ```mermaid\n> flowchart LR\n> ```\n");
});

await test("a blockquoted fence that the quote ends does not hide the diagram after it", () => {
  refusedAt("> ```\n> quote\n\n```mermaid\nflowchart LR\n  A --> B\n```\n", "flowchart LR");
});

await test("a flowchart or graph header with no space before a direction symbol is read and refused", () => {
  refusedAt(mermaid("graph>\n  A --> B"), "graph>");
  refusedAt(mermaid("flowchart<\n  A --> B"), "flowchart<");
  refusedAt(mermaid("graph^\n  A --> B"), "graph^");
});

await test("a list-item fence with a bullet or ordered marker ends with its item, so a later diagram is checked", () => {
  const ticks = "```";
  for (const marker of ["-", "*", "+", "1.", "10)"]) {
    const indent = " ".repeat(marker.length + 1);
    refusedAt(
      `${marker} ${ticks}sh\n${indent}echo hi\n\nText after the list.\n\n${ticks}mermaid\nflowchart LR\n  A --> B\n${ticks}\n`,
      "flowchart LR"
    );
  }
});

await test("a list-item fence inside a blockquote ends with its item, so a later diagram in the quote is checked", () => {
  refusedAt(
    "> - ```sh\n>   echo hi\n>\n> Text after the list.\n>\n> ```mermaid\n> flowchart LR\n>   A --> B\n> ```\n",
    "flowchart LR"
  );
});

await test("a nested list-item fence ends at its own item's content column, so a later diagram is checked", () => {
  refusedAt(
    "- outer\n  - ```sh\n    echo hi\n  - next item\n\n```mermaid\nflowchart LR\n  A --> B\n```\n",
    "flowchart LR"
  );
  refusedAt(
    "- outer\n  - ```sh\n    echo hi\n\nText after the outer item.\n\n```mermaid\nflowchart LR\n  A --> B\n```\n",
    "flowchart LR"
  );
});

await test("blank lines inside a properly indented list-item fence do not end it", () => {
  refusedAt("- ```mermaid\n\n  flowchart LR\n  A --> B\n  ```\n", "flowchart LR");
});

await test("a list-item fence closed at its content column leaves a later diagram checked", () => {
  refusedAt("- ```sh\n  echo hi\n  ```\n\n```mermaid\nflowchart LR\n  A --> B\n```\n", "flowchart LR");
});

await test("the repository's own documents pass", () => {
  const result = spawnSync(process.execPath, [CHECKER], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
