import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const LEAF = path.join(root, "scripts", "outbound-preflight.mjs");
const EXIT_CLEAN = 0;
const EXIT_BLOCKED = 1;
const EXIT_SCAN_ERROR = 2;
const SYNTHETIC_HOST_NUMBER = 4242;
const TERM_MODULUS = 100_000;
const OCTET = 7;
/**
 * @param {...(string | number)} parts
 * @returns {string}
 */
const dotted = (...parts) => parts.join(".");
const CREDENTIAL_FRAGMENT_START = 3;
const NUL = "\0";
const SURFACES = new Set(["baseline", "diff", "commit", "ref", "pull-request", "release", "logs"]);
const LOCAL_GIT_VARIABLES = new Set(
  execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" })
    .split("\n")
    .filter((name) => name !== "")
);

/**
 * The environment of a test child: the repository-local Git variables are removed, and no global Git config is read.
 * @param {Record<string, string>} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
function isolatedEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !LOCAL_GIT_VARIABLES.has(name)));
  return { ...env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: os.devNull, ...extra };
}

/**
 * Runs the leaf and returns its status and both streams, merged as the shell's 2>&1 merged them.
 * @param {string[]} args
 * @param {{ cwd?: string, env?: Record<string, string> }} [options]
 * @returns {{ status: number | null, text: string }}
 */
function leaf(args, options = {}) {
  const run = spawnSync(process.execPath, [LEAF, ...args], {
    cwd: options.cwd,
    encoding: "utf8",
    env: isolatedEnv(options.env),
  });
  return { status: run.status, text: run.stdout + run.stderr };
}

/**
 * A fresh directory for one test, removed when the test ends.
 * @param {import("node:test").TestContext} t
 * @returns {string}
 */
function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "outbound-preflight-test-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

/**
 * A synthetic private term, assembled at run time so the file never carries a value a screen would read.
 * @returns {string}
 */
function syntheticTerm() {
  return ["zz", "synthetic", "private", String(Date.now() % TERM_MODULUS)].join("-");
}

/**
 * Writes a synthetic term set: one literal term and one regular expression for a host shape.
 * @param {string} file
 * @param {string} term
 */
function writeTerms(file, term) {
  writeFileSync(
    file,
    [
      "# synthetic term set, generated per test run",
      `maintainer-path\tliteral\t${term}`,
      `internal-hostname\tregex\t${String.raw`\bsynthetic-host-[0-9]{4}\.invalid\b`}`,
      "",
    ].join("\n")
  );
}

/**
 * An inert credential shaped like a fabricated token, assembled from fragments so no literal shape is in this file.
 * @returns {string}
 */
function inertCredential() {
  return ["ghp", "_", "8nW3cP6aB", "4yL9dU2xD", "7eS0qJ5rG", "1tM8vK3fZ"].join("");
}

/**
 * Escapes a text for use as a literal inside a regular expression.
 * @param {string} text
 * @returns {string}
 */
function literalPattern(text) {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, (character) => `\\${character}`);
}

await test("a missing term set blocks with a scan error", (t) => {
  const dir = tempDir(t);
  const run = leaf([
    "--surface",
    "commit",
    "--terms",
    path.join(dir, "does-not-exist.txt"),
    "--text",
    "an ordinary commit message",
  ]);
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.text, /term set/u);
  assert.match(run.text, /blocked/u);
});

await test("an empty or comments-only term set blocks", (t) => {
  const dir = tempDir(t);
  const terms = path.join(dir, "empty-terms.txt");
  writeFileSync(terms, "");
  const empty = leaf(["--surface", "commit", "--terms", terms, "--text", "an ordinary commit message"]);
  assert.equal(empty.status, EXIT_SCAN_ERROR);
  assert.match(empty.text, /term set/u);
  writeFileSync(terms, "# just a comment\n\n   \n");
  assert.equal(
    leaf(["--surface", "commit", "--terms", terms, "--text", "an ordinary commit message"]).status,
    EXIT_SCAN_ERROR
  );
});

await test("malformed term sets block and name the line or the fault", (t) => {
  const dir = tempDir(t);
  const terms = path.join(dir, "malformed-terms.txt");
  const credentialValue = ["ghp_", "0123456789abcdefghijklmnopqrstuvwxyzAB"].join("");
  /** @type {[string, string][]} */
  const cases = [
    ["maintainer-path\tliteral\n", "line 1"],
    ["not-a-real-class\tliteral\tvalue\n", "unknown class"],
    ["maintainer-path\tsomething-else\tvalue\n", "unknown kind"],
    ["internal-hostname\tregex\t[unclosed\n", "regular expression"],
    [`maintainer-path\tliteral\t${credentialValue}\n`, "credential prefix"],
    ["maintainer-path\tliteral\tvalue\textra\n", "more than three fields"],
    ["maintainer-path\tliteral\tpassword=hunter2\n", "credential assignment"],
    ["maintainer-path\tliteral\tpostgres://user:pass@host\n", "connection string"],
    ["maintainer-path\tliteral\tAb3dEf9hIj2kLm7nOp4qRs8tUv1wXy6zQe0TyUi\n", "high-entropy"],
    [`maintainer-path\tliteral\tvalue${NUL}tail\n`, "NUL byte"],
  ];
  for (const [line, needle] of cases) {
    writeFileSync(terms, line);
    const run = leaf(["--surface", "commit", "--terms", terms, "--text", "hello"]);
    assert.equal(run.status, EXIT_SCAN_ERROR, line);
    assert.match(run.text, /blocked scan-error/u);
    assert.match(run.text, new RegExp(literalPattern(needle), "u"));
  }
});

await test("matching content and a matching ref name are blocked without disclosing the term", (t) => {
  const dir = tempDir(t);
  const term = syntheticTerm();
  const terms = path.join(dir, "terms.txt");
  writeTerms(terms, term);
  const notes = path.join(dir, "notes.txt");
  writeFileSync(notes, `release notes mentioning ${term} in passing\n`);
  const literal = leaf(["--surface", "release", "--terms", terms, "--file", notes]);
  assert.equal(literal.status, EXIT_BLOCKED);
  assert.match(literal.text, /maintainer-path/u);
  assert.ok(!literal.text.includes(term));
  writeFileSync(notes, `ssh to synthetic-host-${SYNTHETIC_HOST_NUMBER}.invalid for the deploy\n`);
  const regex = leaf(["--surface", "release", "--terms", terms, "--file", notes]);
  assert.equal(regex.status, EXIT_BLOCKED);
  assert.match(regex.text, /internal-hostname/u);
  assert.ok(!regex.text.includes(`synthetic-host-${SYNTHETIC_HOST_NUMBER}`));
  const ref = leaf(["--surface", "ref", "--terms", terms, "--text", `feature/${term}`]);
  assert.equal(ref.status, EXIT_BLOCKED);
  assert.ok(!ref.text.includes(term));
});

await test("clean content passes against the synthetic set and against the tracked set", (t) => {
  const dir = tempDir(t);
  const terms = path.join(dir, "terms.txt");
  writeTerms(terms, syntheticTerm());
  const notes = path.join(dir, "notes.txt");
  writeFileSync(notes, "Add a paragraph about ordinary things.\n");
  assert.equal(leaf(["--surface", "commit", "--terms", terms, "--file", notes]).status, EXIT_CLEAN);
  const tracked = leaf(["--surface", "commit", "--text", "Add a paragraph about ordinary things."]);
  assert.equal(tracked.status, EXIT_CLEAN);
  assert.match(tracked.text, /commit: clean/u);
});

await test("a blocked run names its findings without the inert credential, the term, or raw scanner JSON", (t) => {
  const dir = tempDir(t);
  const scoped = path.join(dir, "preflight-tmp");
  mkdirSync(scoped);
  const term = syntheticTerm();
  const terms = path.join(dir, "terms.txt");
  writeTerms(terms, term);
  const credential = inertCredential();
  const notes = path.join(dir, "notes.txt");
  writeFileSync(notes, `deploy notes\n${credential}\nhost ${term} is the target\n`);
  const run = leaf(["--surface", "release", "--terms", terms, "--file", notes], { env: { TMPDIR: scoped } });
  assert.equal(run.status, EXIT_BLOCKED);
  for (const needle of [
    credential,
    credential.slice(CREDENTIAL_FRAGMENT_START),
    term,
    '"Raw"',
    '"RawV2"',
    "SourceMetadata",
  ]) {
    assert.ok(!run.text.includes(needle), needle);
  }
  assert.match(run.text, /blocked/u);
  assert.deepEqual(readdirSync(scoped), []);
});

await test("every surface accepts clean text and blocks the term; an unsupported or input-free run is a scan error", (t) => {
  const dir = tempDir(t);
  const term = syntheticTerm();
  const terms = path.join(dir, "terms.txt");
  writeTerms(terms, term);
  for (const surface of SURFACES) {
    const clean = leaf(["--surface", surface, "--terms", terms, "--text", "ordinary clean text"]);
    assert.equal(clean.status, EXIT_CLEAN, surface);
    assert.match(clean.text, new RegExp(`${surface}: clean`, "u"));
    const blocked = leaf(["--surface", surface, "--terms", terms, "--text", `about ${term}`]);
    assert.equal(blocked.status, EXIT_BLOCKED, surface);
    assert.ok(!blocked.text.includes(term), surface);
  }
  assert.equal(
    leaf(["--surface", "telepathy", "--terms", terms, "--text", "ordinary clean text"]).status,
    EXIT_SCAN_ERROR
  );
  assert.equal(leaf(["--surface", "commit", "--terms", terms]).status, EXIT_SCAN_ERROR);
});

await test("the tracked shape set matches its shapes and leaves ordinary text alone", (t) => {
  const dir = tempDir(t);
  const probe = path.join(dir, "probe.txt");
  /** @type {[string, string][]} */
  const blocked = [
    ["maintainer-path", `/${["Users", "synthetic-user"].join("/")}/notes/`],
    ["maintainer-path", `/${["home", "synthetic-user"].join("/")}/notes/`],
    ["internal-address", `${dotted("10", OCTET)}.0.${OCTET}`],
    ["internal-address", `${dotted("192", "168", OCTET)}.${OCTET}`],
    ["internal-address", `${dotted("172", "20", OCTET)}.${OCTET}`],
    ["internal-address", `${dotted("100", "70", OCTET)}.${OCTET}`],
    ["internal-hostname", `box${OCTET}.local`],
    ["internal-hostname", `box${OCTET}.internal`],
    ["internal-hostname", `box${OCTET}.rack${OCTET}.internal`],
  ];
  for (const [cls, value] of blocked) {
    writeFileSync(probe, `notes referencing ${value} in passing\n`);
    const run = leaf(["--surface", "logs", "--file", probe]);
    assert.equal(run.status, EXIT_BLOCKED, value);
    assert.match(run.text, new RegExp(cls, "u"));
    assert.ok(!run.text.includes(value), value);
  }
  const ordinary = path.join(dir, "ordinary.txt");
  writeFileSync(
    ordinary,
    [
      "The documented form is a repository-relative path such as scripts/run.sh.",
      "A public address is ordinary content, and so is a version: 9.8.7.6, v9.8.7.",
      "A placeholder reads <private-host> or <repository-path>, never a real value.",
      "Local overrides live in .env.local, which the ignore list already covers.",
      "",
    ].join("\n")
  );
  assert.equal(leaf(["--surface", "logs", "--file", ordinary]).status, EXIT_CLEAN);
});

await test("CIDR network prefixes pass, and every host form with an address is blocked", (t) => {
  const dir = tempDir(t);
  const probe = path.join(dir, "probe.txt");
  const hostForms = [
    `${dotted("10", OCTET)}.0.${OCTET}/24`,
    `${dotted("192", "168", OCTET)}.0`,
    `${dotted("172", "20", OCTET)}.${OCTET}:8080`,
    `http://${dotted("100", "70", OCTET)}.${OCTET}/health`,
    `${dotted("10", OCTET)}.0.${OCTET}/`,
  ];
  for (const value of hostForms) {
    writeFileSync(probe, `notes referencing ${value} in passing\n`);
    const run = leaf(["--surface", "logs", "--file", probe]);
    assert.equal(run.status, EXIT_BLOCKED, value);
    assert.match(run.text, /internal-address/u);
  }
  const ranges = path.join(dir, "ranges.txt");
  writeFileSync(
    ranges,
    [
      `docker network create --subnet ${dotted("172", "20", "0", "0")}/16 lab`,
      `block ${dotted("10", "0", "0", "0")}/8, ${dotted("172", "16", "0", "0")}/12, ${dotted("192", "168", "0", "0")}/16, and ${dotted("100", "64", "0", "0")}/10`,
      `podCIDR: "${dotted("10", OCTET, OCTET)}.0/24"`,
      "",
    ].join("\n")
  );
  assert.equal(leaf(["--surface", "logs", "--file", ranges]).status, EXIT_CLEAN);
});

await test("a hostname with a trailing identifier continuation is not a hostname; a real hostname is", (t) => {
  const dir = tempDir(t);
  const probe = path.join(dir, "probe.txt");
  for (const value of [
    `box${OCTET}.local`,
    `box${OCTET}.internal,`,
    `box${OCTET}.lan:22`,
    `box${OCTET}.rack${OCTET}.intranet/`,
  ]) {
    writeFileSync(probe, `ssh to ${value} for the deploy\n`);
    const run = leaf(["--surface", "logs", "--file", probe]);
    assert.equal(run.status, EXIT_BLOCKED, value);
    assert.match(run.text, /internal-hostname/u);
  }
  const identifiers = path.join(dir, "identifiers.txt");
  writeFileSync(
    identifiers,
    [
      "content = data.local_file.config.content",
      "let bound = listener.local_addr()?;",
      "return self.internal_state",
      "",
    ].join("\n")
  );
  assert.equal(leaf(["--surface", "logs", "--file", identifiers]).status, EXIT_CLEAN);
});

await test("a NUL-delimited file list screens every entry and names it exactly as listed", (t) => {
  const dir = tempDir(t);
  const term = syntheticTerm();
  const terms = path.join(dir, "terms.txt");
  writeTerms(terms, term);
  mkdirSync(path.join(dir, "docs", "odd dir"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "clean.md"), "ordinary text\n");
  writeFileSync(path.join(dir, "docs", "odd dir", "a:b notes.md"), `first line\nnotes about ${term}\n`);
  const list = path.join(dir, "inputs.list");
  writeFileSync(list, `docs/clean.md${NUL}docs/odd dir/a:b notes.md${NUL}`);
  const run = leaf(["--surface", "baseline", "--terms", terms, "--file-list", list], { cwd: dir });
  assert.equal(run.status, EXIT_BLOCKED);
  assert.match(run.text, /docs\/odd dir\/a:b notes\.md:2/u);
  assert.ok(!run.text.includes(" docs/clean.md:"));
  assert.ok(!run.text.includes(term));
  const clean = path.join(dir, "clean.list");
  writeFileSync(clean, `docs/clean.md${NUL}`);
  assert.equal(
    leaf(["--surface", "baseline", "--terms", terms, "--file-list", clean], { cwd: dir }).status,
    EXIT_CLEAN
  );
  const missing = path.join(dir, "missing.list");
  writeFileSync(missing, `docs/clean.md${NUL}docs/missing.md${NUL}`);
  assert.equal(
    leaf(["--surface", "baseline", "--terms", terms, "--file-list", missing], { cwd: dir }).status,
    EXIT_SCAN_ERROR
  );
  const empty = path.join(dir, "empty.list");
  writeFileSync(empty, "");
  assert.equal(
    leaf(["--surface", "baseline", "--terms", terms, "--file-list", empty], { cwd: dir }).status,
    EXIT_SCAN_ERROR
  );
  const names = path.join(dir, "names.list");
  writeFileSync(names, `docs/clean.md${NUL}notes-${term}/readme.md${NUL}`);
  const named = leaf(["--surface", "baseline", "--terms", terms, "--names-list", names], { cwd: dir });
  assert.equal(named.status, EXIT_BLOCKED);
  assert.match(named.text, /<baseline-names-1>:2/u);
  assert.ok(!named.text.includes(term));
});

await test("a file list whose last entry is unterminated is a scan error, never a smaller scan", (t) => {
  const dir = tempDir(t);
  const terms = path.join(dir, "terms.txt");
  writeTerms(terms, syntheticTerm());
  writeFileSync(path.join(dir, "a.md"), "ordinary\n");
  writeFileSync(path.join(dir, "b.md"), "ordinary\n");
  const list = path.join(dir, "unterminated.list");
  writeFileSync(list, `a.md${NUL}b.md`);
  const run = leaf(["--surface", "baseline", "--terms", terms, "--file-list", list], { cwd: dir });
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.text, /input list ends before its last entry/u);
});

await test("argument errors are scan errors", (t) => {
  const dir = tempDir(t);
  const terms = path.join(dir, "terms.txt");
  writeTerms(terms, syntheticTerm());
  const refused = [
    ["--surface"],
    ["--surface", "commit", "--file"],
    ["--surface", "commit", "--file-list"],
    ["--bogus", "x"],
    ["--text", "hello"],
    ["--surface", "commit", "--file", path.join(dir, "absent.md")],
  ];
  for (const args of refused) {
    assert.equal(leaf([...args, "--terms", terms]).status, EXIT_SCAN_ERROR, args.join(" "));
  }
  assert.equal(
    leaf(["--surface", "commit", "--terms", path.join(dir, "absent.txt"), "--text", "hello"]).status,
    EXIT_SCAN_ERROR
  );
});
