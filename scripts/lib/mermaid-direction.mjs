// The direction rule of the Diagrams convention, over the tracked Markdown of one repository: every Mermaid diagram
// declares the top-down direction TD, and no diagram type sets another direction with a `direction` line. The
// convention is repo-governance/conventions/writing/diagrams.md. The entry scripts/check-mermaid-direction.mjs runs
// this over its repository. The check reads tracked files only, and skips specs/fixtures, which other repositories
// verify by digest.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const DECLARED_DIRECTION = "TD";
// The body of a fence starts on the line after its opening line.
const BODY_OFFSET = 1;
// A container marker is a blockquote ">" or a list marker followed by a space, after any indentation. A fence inside a
// blockquote or a list item carries its markers on every line, so each line's markers are removed before it is read.
const CONTAINER_MARKER = /^[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))/u;
// A blockquote marker, with the one optional space that follows it.
const QUOTE_MARKER = /^[ \t]*>[ \t]?/u;
// A fence opens with three or more backticks or tildes; its info string names the language.
const FENCE_OPEN = /^(?<fence>`{3,}|~{3,})(?<info>.*)$/u;
// A flowchart or graph header. A flowchart may carry a layout suffix, as in flowchart-elk.
const FLOW_HEADER = /^(?<kind>flowchart(?:-[a-z0-9]+)?|graph)(?=[\s;%<>^]|$)\s*(?<direction>[^\s;%]*)/u;
const DIRECTION_LINE = /^direction\s+(?<direction>\S+)/u;
// A layout direction set by configuration, in a directive or in front matter, such as rankDir.
const RANK_DIR = /"?rankDir"?\s*:\s*"?(?<direction>[A-Za-z]+)"?/u;

/**
 * @typedef {{ file: string, line: number, message: string }} Finding
 */

/**
 * @param {string} root - the repository root
 * @param {NodeJS.ProcessEnv} [env] - the environment for git
 * @returns {string[]} the tracked Markdown files outside specs/fixtures
 */
export function trackedDocuments(root, env = process.env) {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", env });
  return out.split("\0").filter((name) => path.extname(name) === ".md" && !name.startsWith("specs/fixtures/"));
}

/**
 * Removes up to the given number of container markers from the start of a line.
 * @param {string} line
 * @param {number} limit
 * @returns {{ rest: string, markers: number, quotes: number, lists: number }} the rest of the line, with leading space
 *   removed, and how many markers, blockquote markers, and list markers were removed
 */
export function stripMarkers(line, limit) {
  let rest = line;
  let markers = 0;
  let quotes = 0;
  let lists = 0;
  let match = CONTAINER_MARKER.exec(rest);
  while (match && markers < limit) {
    if (match[0].includes(">")) {
      quotes += 1;
    } else {
      lists += 1;
    }
    markers += 1;
    rest = rest.slice(match[0].length);
    match = CONTAINER_MARKER.exec(rest);
  }
  return { lists, markers, quotes, rest: rest.trimStart() };
}

/**
 * Measures where a line's content starts once the given number of blockquote markers is removed. Columns count from
 * the start of the raw line, so they compare with the column of a fence opened on a list item.
 * @param {string} line
 * @param {number} quotes
 * @returns {{ blank: boolean, column: number }}
 */
export function contentOf(line, quotes) {
  let rest = line;
  let column = 0;
  for (let depth = 0; depth < quotes; depth += 1) {
    const marker = QUOTE_MARKER.exec(rest);
    if (!marker) {
      break;
    }
    column += marker[0].length;
    rest = rest.slice(marker[0].length);
  }
  return { blank: rest.trim() === "", column: column + (rest.length - rest.trimStart().length) };
}

/**
 * Reads a fence's opening line: its container markers, then its fence and info string.
 * @param {string} line
 * @returns {{ column: number, fence: string, info: string, lists: number, markers: number, quotes: number } | null}
 *   column is where the fence starts in the raw line
 */
export function openingOf(line) {
  const stripped = stripMarkers(line, Number.POSITIVE_INFINITY);
  const open = FENCE_OPEN.exec(stripped.rest);
  if (!open?.groups) {
    return null;
  }
  const { fence = "", info = "" } = open.groups;
  return {
    column: line.length - stripped.rest.length,
    fence,
    info,
    lists: stripped.lists,
    markers: stripped.markers,
    quotes: stripped.quotes,
  };
}

/**
 * Whether a line closes a fence opened by a run of the given character and at least the given length.
 * @param {string} line
 * @param {string} character
 * @param {number} length
 * @returns {boolean}
 */
export function closesFence(line, character, length) {
  const trimmed = line.trim();
  return trimmed.length >= length && trimmed === character.repeat(trimmed.length);
}

/**
 * Splits one diagram line into its diagram text and the text of any directive on it. A directive may open on one line
 * and close on a later one, and a comment runs to the end of its line.
 * @param {string} line
 * @param {{ inDirective: boolean }} state - carried from one line to the next
 * @returns {{ code: string, directive: string }}
 */
export function splitLine(line, state) {
  let code = "";
  let directive = "";
  let index = 0;
  while (index < line.length) {
    if (state.inDirective) {
      const end = line.indexOf("}%%", index);
      if (end === -1) {
        directive += line.slice(index);
        break;
      }
      directive += line.slice(index, end);
      state.inDirective = false;
      index = end + "}%%".length;
    } else if (line.startsWith("%%{", index)) {
      state.inDirective = true;
      index += "%%{".length;
    } else if (line.startsWith("%%", index)) {
      break;
    } else {
      code += line.charAt(index);
      index += 1;
    }
  }
  return { code, directive };
}

/**
 * Finds where a diagram's own lines start, after any front matter.
 * @param {string[]} body
 * @returns {number} the index of the first line after the front matter, or -1 when the front matter never closes
 */
export function diagramStart(body) {
  if (body[0]?.trim() !== "---") {
    return 0;
  }
  const close = body.findIndex((line, index) => index > 0 && line.trim() === "---");
  return close === -1 ? -1 : close + 1;
}

/**
 * The diagram text and the directive text of one line of a diagram.
 * @typedef {{ code: string, configuration: string }} Row
 */

/**
 * Splits each line of a diagram into its diagram text and its directive text. Front matter lines are configuration.
 * @param {string[]} body
 * @param {number} start - the index of the first line after the front matter
 * @returns {{ rows: Row[], open: boolean, openedAt: number }} one row per line, open is true when a directive is
 *   still open after the last line, and openedAt is the line where that directive opened
 */
export function splitBody(body, start) {
  const state = { inDirective: false };
  let openedAt = -1;
  /** @type {Row[]} */
  const rows = [];
  for (const [index, line = ""] of body.entries()) {
    if (index < start) {
      rows.push({ code: "", configuration: line });
      continue;
    }
    const wasOpen = state.inDirective;
    const split = splitLine(line, state);
    if (!wasOpen && state.inDirective) {
      openedAt = index;
    }
    rows.push({ code: split.code, configuration: split.directive });
  }
  return { open: state.inDirective, openedAt, rows };
}

/**
 * Finds the diagram header: the first line from the start that holds diagram text.
 * @param {string[]} code
 * @param {number} start
 * @returns {{ direction: string, index: number, kind: string } | null}
 */
export function headerOf(code, start) {
  const index = code.findIndex((line, position) => position >= start && line.trim() !== "");
  if (index === -1) {
    return null;
  }
  const [line = ""] = code.slice(index, index + 1);
  const flow = FLOW_HEADER.exec(line.trimStart());
  if (!flow?.groups) {
    return null;
  }
  const { direction = "", kind = "" } = flow.groups;
  return { direction, index, kind };
}

/**
 * Reports each direction the rule refuses in one Mermaid block.
 * @param {string} file
 * @param {string[]} body - the lines between the fences, with their container markers removed
 * @param {number} firstLine - the line number of the first body line
 * @returns {Finding[]}
 */
export function checkDiagram(file, body, firstLine) {
  /** @type {Finding[]} */
  const findings = [];
  /**
   * @param {number} index
   * @param {string} message
   */
  const report = (index, message) => {
    findings.push({ file, line: firstLine + index, message });
  };

  const start = diagramStart(body);
  if (start === -1) {
    report(0, "front matter is not closed; end it with --- before the diagram header");
    return findings;
  }
  const split = splitBody(body, start);
  if (split.open) {
    report(split.openedAt, "directive is not closed; end it with }%% before the diagram header");
    return findings;
  }

  const header = headerOf(
    split.rows.map((row) => row.code),
    start
  );
  if (header && header.direction !== DECLARED_DIRECTION) {
    const found = header.direction === "" ? "no direction" : `direction ${header.direction}`;
    report(header.index, `${header.kind} declares ${found}; declare ${DECLARED_DIRECTION}`);
  }

  for (const [index, row] of split.rows.entries()) {
    const directive = DIRECTION_LINE.exec(row.code.trimStart());
    const direction = directive?.groups?.direction ?? DECLARED_DIRECTION;
    if (direction !== DECLARED_DIRECTION) {
      report(index, `a diagram sets direction ${direction}; declare ${DECLARED_DIRECTION}`);
    }
    const ranked = RANK_DIR.exec(row.configuration);
    const rank = ranked?.groups?.direction ?? DECLARED_DIRECTION;
    if (rank !== DECLARED_DIRECTION) {
      report(index, `a diagram sets rankDir ${rank}; declare ${DECLARED_DIRECTION}`);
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
export function checkDocument(file, text) {
  const lines = text.split("\n");
  /** @type {Finding[]} */
  const findings = [];
  let diagrams = 0;
  let index = 0;
  while (index < lines.length) {
    const [openLine = ""] = lines.slice(index, index + 1);
    const open = openingOf(openLine);
    if (!open || (open.fence.startsWith("`") && open.info.includes("`"))) {
      index += 1;
      continue;
    }
    // A fence inside a blockquote ends when the quote does: a line without its marker ends the block unclosed.
    // A fence opened on a list item ends with that item: a non-blank line indented less than the item's content
    // column ends it unclosed, and scanning resumes on that line, as CommonMark does.
    let close = index + BODY_OFFSET;
    let ended = false;
    while (close < lines.length) {
      const [line = ""] = lines.slice(close, close + 1);
      const inner = stripMarkers(line, open.markers);
      if (open.quotes > 0 && inner.quotes < open.quotes) {
        ended = true;
        break;
      }
      if (open.lists > 0) {
        const content = contentOf(line, open.quotes);
        if (!content.blank && content.column < open.column) {
          ended = true;
          break;
        }
      }
      if (closesFence(inner.rest, open.fence.charAt(0), open.fence.length)) {
        break;
      }
      close += 1;
    }
    if (open.info.trim().split(/\s+/u)[0] === "mermaid") {
      diagrams += 1;
      const body = lines.slice(index + BODY_OFFSET, close).map((line) => stripMarkers(line, open.markers).rest);
      findings.push(...checkDiagram(file, body, index + 1 + BODY_OFFSET));
    }
    index = ended ? close : close + 1;
  }
  return { diagrams, findings };
}

/**
 * Runs the direction check over the tracked Markdown of one repository, and returns what the entry writes.
 * @param {string} root - the repository root
 * @param {NodeJS.ProcessEnv} [env] - the environment for git
 * @returns {{ exitCode: number, stdout: string }}
 */
export function runMermaidDirection(root, env = process.env) {
  const documents = trackedDocuments(root, env);
  /** @type {Finding[]} */
  const findings = [];
  let diagrams = 0;
  for (const file of documents) {
    const checked = checkDocument(file, readFileSync(path.join(root, file), "utf8"));
    findings.push(...checked.findings);
    diagrams += checked.diagrams;
  }
  if (findings.length > 0) {
    const stdout = findings.map((finding) => `${finding.file}:${finding.line}: ${finding.message}\n`).join("");
    return { exitCode: 1, stdout };
  }
  return {
    exitCode: 0,
    stdout: `mermaid-direction: checked ${diagrams} diagrams in ${documents.length} tracked documents, no findings\n`,
  };
}
