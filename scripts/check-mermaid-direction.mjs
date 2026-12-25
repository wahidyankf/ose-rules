// Checks the direction rule of the Diagrams convention over the tracked Markdown: every Mermaid diagram declares the
// top-down direction TD, so a flowchart or graph never flows left to right, right to left, or bottom to top, and no
// diagram type sets another direction with a `direction` line. The convention is
// repo-governance/conventions/writing/diagrams.md, and the mermaid-direction gate runs this at the pull-request surface.
// It reads tracked files only, and skips specs/fixtures, which other repositories verify by digest.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const DECLARED_DIRECTION = "TD";
// The body of a fence starts on the line after its opening line.
const BODY_OFFSET = 1;
// A fence opens with three or more backticks or tildes after any indentation; its info string names the language.
const FENCE_OPEN = /^\s*(?<fence>`{3,}|~{3,})(?<info>.*)$/u;
const FLOW_HEADER = /^\s*(?<kind>flowchart|graph)\b\s*(?<direction>[^\s;%]*)/u;
const DIRECTION_LINE = /^\s*direction\s+(?<direction>\S+)/u;

/**
 * @typedef {{ file: string, line: number, message: string }} Finding
 */

/**
 * @returns {string[]} the tracked Markdown files outside specs/fixtures
 */
function trackedDocuments() {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
  return out.split("\0").filter((name) => path.extname(name) === ".md" && !name.startsWith("specs/fixtures/"));
}

/**
 * Whether a line closes a fence opened by a run of the given character and at least the given length.
 * @param {string} line
 * @param {string} character
 * @param {number} length
 * @returns {boolean}
 */
function closesFence(line, character, length) {
  const trimmed = line.trim();
  return trimmed.length >= length && trimmed === character.repeat(trimmed.length);
}

/**
 * The index of the diagram header: a block may open with YAML front matter, and comment or blank lines may precede it.
 * @param {string[]} body
 * @returns {number}
 */
function headerIndex(body) {
  let index = 0;
  if (body[0]?.trim() === "---") {
    index = body.indexOf("---", BODY_OFFSET) + BODY_OFFSET;
  }
  while (index < body.length && (body[index]?.trim() === "" || body[index]?.trimStart().startsWith("%%") === true)) {
    index += 1;
  }
  return index;
}

/**
 * Reports each direction the rule refuses in one Mermaid block.
 * @param {string} file
 * @param {string[]} body - the lines between the fences
 * @param {number} firstLine - the line number of the first body line
 * @returns {Finding[]}
 */
function checkDiagram(file, body, firstLine) {
  /** @type {Finding[]} */
  const findings = [];
  const header = headerIndex(body);
  const flow = FLOW_HEADER.exec(body[header] ?? "");
  if (flow?.groups) {
    const kind = flow.groups.kind ?? "";
    const direction = flow.groups.direction ?? "";
    if (direction !== DECLARED_DIRECTION) {
      const found = direction === "" ? "no direction" : `direction ${direction}`;
      findings.push({
        file,
        line: firstLine + header,
        message: `${kind} declares ${found}; declare ${DECLARED_DIRECTION}`,
      });
    }
  }
  for (const [index, line] of body.entries()) {
    const directive = DIRECTION_LINE.exec(line);
    const direction = directive?.groups?.direction ?? DECLARED_DIRECTION;
    if (direction !== DECLARED_DIRECTION) {
      findings.push({
        file,
        line: firstLine + index,
        message: `a diagram sets direction ${direction}; declare ${DECLARED_DIRECTION}`,
      });
    }
  }
  return findings;
}

/**
 * Walks one document's lines and checks each fence whose language is mermaid.
 * @param {string} file
 * @param {string} text
 * @returns {{ diagrams: number, findings: Finding[] }}
 */
function checkDocument(file, text) {
  const lines = text.split("\n");
  /** @type {Finding[]} */
  const findings = [];
  let diagrams = 0;
  let index = 0;
  while (index < lines.length) {
    const open = FENCE_OPEN.exec(lines[index] ?? "");
    const fence = open?.groups?.fence ?? "";
    const info = open?.groups?.info ?? "";
    if (!open || (fence.startsWith("`") && info.includes("`"))) {
      index += 1;
      continue;
    }
    let close = index + BODY_OFFSET;
    while (close < lines.length && !closesFence(lines[close] ?? "", fence.charAt(0), fence.length)) {
      close += 1;
    }
    if (info.trim().split(/\s+/u)[0] === "mermaid") {
      diagrams += 1;
      findings.push(...checkDiagram(file, lines.slice(index + BODY_OFFSET, close), index + 1 + BODY_OFFSET));
    }
    index = close + BODY_OFFSET;
  }
  return { diagrams, findings };
}

const documents = trackedDocuments();
/** @type {Finding[]} */
const findings = [];
let diagrams = 0;
for (const file of documents) {
  const checked = checkDocument(file, readFileSync(path.join(root, file), "utf8"));
  findings.push(...checked.findings);
  diagrams += checked.diagrams;
}

if (findings.length > 0) {
  for (const finding of findings) {
    process.stdout.write(`${finding.file}:${finding.line}: ${finding.message}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(
    `mermaid-direction: checked ${diagrams} diagrams in ${documents.length} tracked documents, no findings\n`
  );
}
