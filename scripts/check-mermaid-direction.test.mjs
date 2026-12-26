import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, copyFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  checkDiagram,
  checkDocument,
  closesFence,
  contentOf,
  diagramStart,
  headerOf,
  openingOf,
  runMermaidDirection,
  splitBody,
  splitLine,
  stripMarkers,
  trackedDocuments,
} from "./lib/mermaid-direction.mjs";

const root = path.resolve(import.meta.dirname, "..");
const CHECKER = "scripts/check-mermaid-direction.mjs";
const LIBRARY = "scripts/lib/mermaid-direction.mjs";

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
    mkdirSync(path.join(fixture, "scripts/lib"));
    copyFileSync(path.join(root, LIBRARY), path.join(fixture, LIBRARY));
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

/**
 * The Mermaid direction line numbers and counts that the unit cases below name.
 */
const LINE = { fifth: 5, first: 1, fourth: 4, second: 2, tenth: 10, third: 3 };
const COUNT = { four: 4, ten: 10, three: 3, two: 2 };

/**
 * A finding, as the library reports it for the document named in each case.
 * @param {number} line
 * @param {string} message
 * @returns {{ file: string, line: number, message: string }}
 */
const finding = (line, message) => ({ file: "doc.md", line, message });

/**
 * An environment without Git selectors, with the fixture's parent as the ceiling, so Git reads only the fixture.
 * @param {string} fixture
 * @returns {NodeJS.ProcessEnv}
 */
function isolatedEnv(fixture) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  return Object.assign(env, {
    GIT_CEILING_DIRECTORIES: path.dirname(fixture),
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_SYSTEM: os.devNull,
  });
}

/**
 * Builds a fixture repository whose tracked files are the given ones, for the in-process library checks.
 * @param {Record<string, string>} files
 * @returns {{ env: NodeJS.ProcessEnv, fixture: string }}
 */
function trackedFixture(files) {
  const fixture = mkdtempSync(path.join(os.tmpdir(), "mermaid-direction-unit-"));
  const env = isolatedEnv(fixture);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(fixture, name)), { recursive: true });
    writeFileSync(path.join(fixture, name), text);
  }
  execFileSync("git", ["init", "--quiet", fixture], { env });
  if (Object.keys(files).length > 0) {
    execFileSync("git", ["add", "--", ...Object.keys(files)], { cwd: fixture, env });
  }
  return { env, fixture };
}

await test("stripMarkers removes blockquote and list markers up to the limit", () => {
  assert.deepEqual(stripMarkers("> > ```mermaid", Number.POSITIVE_INFINITY), {
    lists: 0,
    markers: COUNT.two,
    quotes: COUNT.two,
    rest: "```mermaid",
  });
  assert.deepEqual(stripMarkers("1. 2) x", Number.POSITIVE_INFINITY), {
    lists: COUNT.two,
    markers: COUNT.two,
    quotes: 0,
    rest: "x",
  });
  assert.deepEqual(stripMarkers("  - - x", 1), { lists: 1, markers: 1, quotes: 0, rest: "- x" });
  assert.deepEqual(stripMarkers("> x", 0), { lists: 0, markers: 0, quotes: 0, rest: "> x" });
});

await test("contentOf measures the content column after the blockquote markers", () => {
  assert.deepEqual(contentOf("> > code", COUNT.two), { blank: false, column: COUNT.four });
  assert.deepEqual(contentOf("> ", 1), { blank: true, column: COUNT.two });
  assert.deepEqual(contentOf("  >x", COUNT.two), { blank: false, column: COUNT.three });
  assert.deepEqual(contentOf("   code", 0), { blank: false, column: COUNT.three });
});

await test("openingOf reads a fence, its info string, its markers, and its column", () => {
  assert.deepEqual(openingOf("```mermaid"), {
    column: 0,
    fence: "```",
    info: "mermaid",
    lists: 0,
    markers: 0,
    quotes: 0,
  });
  assert.deepEqual(openingOf("> - ~~~js"), {
    column: COUNT.four,
    fence: "~~~",
    info: "js",
    lists: 1,
    markers: COUNT.two,
    quotes: 1,
  });
  assert.equal(openingOf("plain text"), null);
});

await test("closesFence accepts a run of at least the opening length and nothing else", () => {
  assert.equal(closesFence("```", "`", COUNT.three), true);
  assert.equal(closesFence("  ````  ", "`", COUNT.three), true);
  assert.equal(closesFence("``", "`", COUNT.three), false);
  assert.equal(closesFence("``` x", "`", COUNT.three), false);
});

await test("splitLine separates diagram text from directives and comments across lines", () => {
  assert.deepEqual(splitLine("flowchart TD %% note", { inDirective: false }), { code: "flowchart TD ", directive: "" });
  const closed = { inDirective: false };
  assert.deepEqual(splitLine('%%{init: {"rankDir": "LR"}}%% A', closed), {
    code: " A",
    directive: 'init: {"rankDir": "LR"}',
  });
  assert.equal(closed.inDirective, false);
  const open = { inDirective: false };
  assert.deepEqual(splitLine("%%{init:", open), { code: "", directive: "init:" });
  assert.equal(open.inDirective, true);
  assert.deepEqual(splitLine("rankDir: LR", open), { code: "", directive: "rankDir: LR" });
  assert.deepEqual(splitLine("}%% graph TD", open), { code: " graph TD", directive: "" });
  assert.equal(open.inDirective, false);
});

await test("diagramStart skips a closed front matter and reports an unclosed one", () => {
  assert.equal(diagramStart(["flowchart TD"]), 0);
  assert.equal(diagramStart([]), 0);
  assert.equal(diagramStart(["---", "title: x", "---", "flowchart TD"]), COUNT.three);
  assert.equal(diagramStart(["---", "title: x"]), -1);
});

await test("headerOf finds the first non-blank line and reads a flowchart or graph direction", () => {
  assert.deepEqual(headerOf(["", "  flowchart LR", "A --> B"], 0), { direction: "LR", index: 1, kind: "flowchart" });
  assert.deepEqual(headerOf(["graph"], 0), { direction: "", index: 0, kind: "graph" });
  assert.deepEqual(headerOf(["flowchart-elk TD"], 0), { direction: "TD", index: 0, kind: "flowchart-elk" });
  assert.equal(headerOf(["sequenceDiagram"], 0), null);
  assert.equal(headerOf([], 0), null);
});

await test("splitBody records the configuration of front matter and of an open directive", () => {
  const split = splitBody(["---", "a: 1", "---", "flowchart TD", "%%{init:", 'rankDir: "LR"', "}%%"], COUNT.three);
  assert.equal(split.open, false);
  assert.equal(split.openedAt, COUNT.four);
  assert.equal(split.rows[1]?.configuration, "a: 1");
  assert.equal(split.rows[3]?.code, "flowchart TD");
  assert.equal(split.rows[5]?.configuration, 'rankDir: "LR"');
  const unclosed = splitBody(["%%{init:", "x"], 0);
  assert.equal(unclosed.open, true);
  assert.equal(unclosed.openedAt, 0);
});

await test("checkDiagram reports each refused direction at the line that sets it", () => {
  assert.deepEqual(checkDiagram("doc.md", ["flowchart LR", "A --> B"], LINE.tenth), [
    finding(LINE.tenth, "flowchart declares direction LR; declare TD"),
  ]);
  assert.deepEqual(checkDiagram("doc.md", ["graph"], COUNT.three), [
    finding(COUNT.three, "graph declares no direction; declare TD"),
  ]);
  assert.deepEqual(checkDiagram("doc.md", ["---", "title: x"], LINE.fifth), [
    finding(LINE.fifth, "front matter is not closed; end it with --- before the diagram header"),
  ]);
  assert.deepEqual(checkDiagram("doc.md", ["%%{init:", "x"], LINE.fifth), [
    finding(LINE.fifth, "directive is not closed; end it with }%% before the diagram header"),
  ]);
  assert.deepEqual(checkDiagram("doc.md", ["flowchart TD", "direction LR"], LINE.first), [
    finding(LINE.second, "a diagram sets direction LR; declare TD"),
  ]);
  assert.deepEqual(checkDiagram("doc.md", ["flowchart TD", "subgraph s", "direction BT", "end"], LINE.first), [
    finding(LINE.third, "a diagram sets direction BT; declare TD"),
  ]);
  assert.deepEqual(
    checkDiagram("doc.md", ["flowchart TD", '%%{init: {"flowchart": {"rankDir": "BT"}}}%%'], LINE.first),
    [finding(LINE.second, "a diagram sets rankDir BT; declare TD")]
  );
  assert.deepEqual(checkDiagram("doc.md", ["sequenceDiagram", "A->>B: hi"], LINE.first), []);
});

await test("checkDocument reads each mermaid fence and skips other fences", () => {
  const plain = checkDocument("doc.md", "```mermaid\nflowchart LR\nA --> B\n```\n");
  assert.equal(plain.diagrams, 1);
  assert.deepEqual(
    plain.findings.map((item) => item.line),
    [LINE.second]
  );
  const other = checkDocument("doc.md", "```js\nflowchart LR\n```\n");
  assert.deepEqual(other, { diagrams: 0, findings: [] });
  const notFence = checkDocument("doc.md", "```mermaid `x\nflowchart LR\n```\n");
  assert.deepEqual(notFence, { diagrams: 0, findings: [] });
  const unclosed = checkDocument("doc.md", "```mermaid\nflowchart LR");
  assert.equal(unclosed.diagrams, 1);
  assert.deepEqual(
    unclosed.findings.map((item) => item.line),
    [LINE.second]
  );
});

await test("a blockquote fence ends at the first line without its marker", () => {
  const result = checkDocument("doc.md", "> ```mermaid\n> flowchart LR\nflowchart TD\n");
  assert.equal(result.diagrams, 1);
  assert.deepEqual(
    result.findings.map((item) => item.line),
    [LINE.second]
  );
});

await test("a list-item fence ends at the first less-indented line and reads blank lines inside it", () => {
  const ended = checkDocument("doc.md", "- ```mermaid\n  flowchart LR\nnext\n");
  assert.deepEqual(
    ended.findings.map((item) => item.line),
    [LINE.second]
  );
  const blank = checkDocument("doc.md", "- ```mermaid\n\n  flowchart LR\n  ```\n");
  assert.equal(blank.diagrams, 1);
  assert.deepEqual(
    blank.findings.map((item) => item.line),
    [LINE.third]
  );
});

await test("trackedDocuments lists tracked Markdown outside specs/fixtures and fails closed without git", () => {
  const documents = trackedDocuments(root);
  assert.ok(documents.includes("AGENTS.md"));
  assert.ok(documents.every((name) => name.endsWith(".md") && !name.startsWith("specs/fixtures/")));
  assert.throws(() => trackedDocuments(path.join(root, "no-such-directory")));
});

await test("runMermaidDirection refuses a bad diagram, skips excluded documents, and reports a clean set", () => {
  const bad = trackedFixture({ "doc.md": mermaid("flowchart LR\n  A --> B") });
  try {
    assert.deepEqual(runMermaidDirection(bad.fixture, bad.env), {
      exitCode: 1,
      stdout: "doc.md:2: flowchart declares direction LR; declare TD\n",
    });
  } finally {
    rmSync(bad.fixture, { force: true, recursive: true });
  }
  const clean = trackedFixture({
    "doc.md": mermaid("flowchart TD\n  A --> B"),
    "notes.txt": mermaid("flowchart LR"),
    "specs/fixtures/digest.md": mermaid("flowchart LR"),
  });
  try {
    assert.deepEqual(runMermaidDirection(clean.fixture, clean.env), {
      exitCode: 0,
      stdout: "mermaid-direction: checked 1 diagrams in 1 tracked documents, no findings\n",
    });
  } finally {
    rmSync(clean.fixture, { force: true, recursive: true });
  }
  const empty = trackedFixture({});
  try {
    assert.equal(runMermaidDirection(empty.fixture, empty.env).exitCode, 0);
  } finally {
    rmSync(empty.fixture, { force: true, recursive: true });
  }
  assert.throws(() => runMermaidDirection(path.join(root, "no-such-directory")));
});
