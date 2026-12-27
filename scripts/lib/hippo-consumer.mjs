import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { captureSync, linesOf, stdio, stripTrailingNewlines } from "./process.mjs";

// Git grep exits 1 when nothing matched and 0 when something did; any other status means the search did not run.
const NO_MATCH = 1;
const SCHEMA_IDENTITY = 1;
const SCHEMA_LOCAL = 3;
const INTEGRATION_PATH = "repo-governance/development/workflow/integration-path.md";
const RESOURCE_RULE = "repo-governance/development/workflow/resource-aware-development.md";
const RESOURCE_PHRASES = [
  "exit `124`",
  "schema-1 `never-started` receipt",
  "exit `125`",
  "never retry blindly",
  "namespaced reason on stderr",
  "read the Hippo repository at the commit",
  "in `hippo.lock`, then align",
  "worktree-local wrapper",
  "./hippo status",
  "30 days",
];
// The searches read tracked files. The entry and this library are excluded because they name the patterns.
const SEARCH_EXCLUDES = [":(exclude)scripts/worktree-layout-audit.sh", ":(exclude)scripts/check-hippo-consumer.mjs"];
const TIER_PATTERN = String.raw`\./hippo run --class (ephemeral|service|transactional)`;
const NESTED_PATTERN = String.raw`\./hippo run .*-- (rtk )?npm (run|test)( |$)`;
const CI_PHRASE = "gate run --surface ci";
const NESTED_FAILURE = "the search for HIPPO commands double-guarding package scripts could not run";
const CI_SURFACES = [".github", ".husky", "package.json", "AGENTS.md", "README.md"];
const COMPLETE_TIER = "./hippo run --class ephemeral --resource-tier heavy";
const CHECK_COMPLETE = "scripts/check-complete.mjs";

/**
 * The search a check runs through git. A test replaces it to make a search fail.
 * @typedef {typeof captureSync} Search
 */

/**
 * Reads a file as text. A file that cannot be read reads as empty, so every check on it fails.
 * @param {string} root
 * @param {string} rel
 * @returns {string}
 */
function textOf(root, rel) {
  try {
    return readFileSync(path.join(root, rel), "utf8");
  } catch {
    return "";
  }
}

/**
 * Parses a JSON file, or returns undefined when it is missing or malformed.
 * @param {string} root
 * @param {string} rel
 * @returns {unknown}
 */
function jsonOf(root, rel) {
  try {
    return JSON.parse(textOf(root, rel));
  } catch {
    // A file that cannot be read has no text; the caller reads it as missing.
  }
}

/**
 * Reads a nested field of parsed JSON. A field that is missing, or sits under a value that is not an object, is
 * undefined.
 * @param {unknown} value
 * @param {string[]} keys
 * @returns {unknown}
 */
function field(value, ...keys) {
  let current = value;
  for (const key of keys) {
    if (typeof current !== "object" || current === null) {
      return;
    }
    current = Reflect.get(current, key);
  }
  return current;
}

/**
 * Tells whether a value is truthy the way jq is: only null and false are not.
 * @param {unknown} value
 * @returns {boolean}
 */
function truthy(value) {
  return value !== undefined && value !== null && value !== false;
}

/**
 * Returns no problem when the condition holds, and the message otherwise.
 * @param {boolean} ok
 * @param {string} message
 * @returns {string | undefined}
 */
function unless(ok, message) {
  if (ok) {
    return;
  }
  return message;
}

/**
 * Searches tracked files through git and returns the status and the lines of the result.
 * @param {Search} search
 * @param {string} root
 * @param {string} pattern
 * @returns {{ hits: string[], status: number, text: string }}
 */
function gitSearch(search, root, pattern) {
  const result = search("git", ["-C", root, "grep", "-n", "-E", pattern, "--", ".", ...SEARCH_EXCLUDES], {
    env: process.env,
  });
  return { hits: linesOf(result.stdout), status: result.status, text: result.stdout };
}

/**
 * The HIPPO commands that run without a --resource-tier.
 * @param {string} root
 * @param {Search} search
 * @returns {string | undefined}
 */
function tierProblem(root, search) {
  const result = gitSearch(search, root, TIER_PATTERN);
  if (result.status > NO_MATCH) {
    return `the search for HIPPO commands missing --resource-tier could not run (git grep status ${result.status})`;
  }
  const findings = result.hits.filter((line) => !line.includes("--resource-tier"));
  if (findings.length > 0) {
    return `HIPPO commands missing --resource-tier:\n${findings.join("\n")}`;
  }
}

/**
 * The HIPPO commands that run a package script under a second guard.
 * @param {string} root
 * @param {Search} search
 * @returns {string | undefined}
 */
function nestedProblem(root, search) {
  const result = gitSearch(search, root, NESTED_PATTERN);
  if (result.status === 0) {
    return `HIPPO commands double-guard package scripts:\n${stripTrailingNewlines(result.text)}`;
  }
  if (result.status !== NO_MATCH) {
    return `${NESTED_FAILURE} (git grep status ${result.status})`;
  }
}

/**
 * Lists the files under a path, sorted, with a directory replaced by the files it holds.
 * @param {string} absolute
 * @returns {string[]}
 */
function filesUnder(absolute) {
  if (!statSync(absolute).isDirectory()) {
    return [absolute];
  }
  return readdirSync(absolute)
    .toSorted()
    .flatMap((name) => filesUnder(path.join(absolute, name)));
}

/**
 * Finds the files that run the CI surface directly. A surface path that cannot be read makes the search fail.
 * @param {string} root
 * @returns {string[] | undefined} the relative paths, or undefined when the search could not run
 */
function ciHits(root) {
  const hits = [];
  try {
    for (const surface of CI_SURFACES) {
      for (const file of filesUnder(path.join(root, surface))) {
        if (readFileSync(file, "utf8").includes(CI_PHRASE)) {
          hits.push(path.relative(root, file));
        }
      }
    }
  } catch {
    return;
  }
  return hits;
}

/**
 * The CI-surface problem, if any.
 * @param {string} root
 * @returns {string | undefined}
 */
function ciProblem(root) {
  const hits = ciHits(root);
  if (hits === undefined) {
    return "the search for 'gate run --surface ci' could not run (grep status 2)";
  }
  if (hits.length > 0) {
    return `these files run 'gate run --surface ci' directly: ${hits.join(" ")}`;
  }
}

/**
 * The checks in their fixed order. The first failure reported is always the same.
 * @param {string} root
 * @param {Search} search
 * @returns {Array<() => string | undefined>}
 */
function stepsFor(root, search) {
  const identity = jsonOf(root, "hippo.identity.json");
  const local = jsonOf(root, "hippo.local.json.example");
  const lock = textOf(root, "hippo.lock");
  const hippo = textOf(root, "hippo");
  const pkg = jsonOf(root, "package.json");
  const complete = field(pkg, "scripts", "check:complete");
  return [
    () =>
      unless(
        field(identity, "schemaVersion") === SCHEMA_IDENTITY && field(identity, "source") === "ose-rules",
        "hippo.identity.json does not declare schemaVersion 1 and source ose-rules"
      ),
    () =>
      unless(
        field(local, "schemaVersion") === SCHEMA_LOCAL &&
          ["light", "standard", "heavy"].every((tier) => truthy(field(local, "coordination", "tiers", tier))),
        "hippo.local.json.example does not declare schemaVersion 3 with the light, standard, and heavy tiers"
      ),
    () =>
      unless(
        /^version=v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/mu.test(lock),
        "hippo.lock does not pin a version as vMAJOR.MINOR.PATCH"
      ),
    () => unless(/^commit=[0-9a-f]{40}$/mu.test(lock), "hippo.lock does not pin a 40-character commit"),
    () => unless(hippo.includes("HIPPO_DEFAULT_IDENTITY"), "the hippo script does not name HIPPO_DEFAULT_IDENTITY"),
    () =>
      unless(
        hippo.includes("--path-format=absolute --git-common-dir"),
        "the hippo script does not resolve the common Git directory with --path-format=absolute --git-common-dir"
      ),
    () =>
      unless(
        /^\/?worktrees\/$/mu.test(textOf(root, ".gitignore")),
        ".gitignore does not ignore the worktrees/ directory"
      ),
    () =>
      unless(
        textOf(root, INTEGRATION_PATH).includes("{repository location}/worktrees/<task>"),
        `${INTEGRATION_PATH} does not state {repository location}/worktrees/<task>`
      ),
    ...RESOURCE_PHRASES.map(
      (phrase) => () =>
        unless(textOf(root, RESOURCE_RULE).includes(phrase), `${RESOURCE_RULE} does not state ${phrase}`)
    ),
    () => tierProblem(root, search),
    () => nestedProblem(root, search),
    () =>
      unless(
        field(pkg, "scripts", "format") === "oxfmt --write .",
        "package.json does not set the format script to oxfmt --write ."
      ),
    () =>
      unless(
        typeof complete === "string" && complete.includes(COMPLETE_TIER) && complete.includes(CHECK_COMPLETE),
        `package.json does not run ${CHECK_COMPLETE} under the heavy ephemeral HIPPO class`
      ),
    () =>
      unless(
        textOf(root, "AGENTS.md").includes("./rhino harness adapters generate"),
        "AGENTS.md does not name ./rhino harness adapters generate"
      ),
    () =>
      unless(
        textOf(root, "README.md").includes("./rhino harness adapters validate"),
        "README.md does not name ./rhino harness adapters validate"
      ),
    () => ciProblem(root),
  ];
}

/**
 * Finds the first failed obligation of the HIPPO consumer and worktree containment rule.
 * @param {string} root
 * @param {Search} [search]
 * @returns {string | undefined} the reason, or undefined when every obligation is met
 */
export function consumerProblem(root, search = captureSync) {
  for (const step of stepsFor(root, search)) {
    const problem = step();
    if (problem !== undefined) {
      return problem;
    }
  }
}

/**
 * Runs the HIPPO consumer and worktree containment check over a repository root and reports the result.
 * @param {{ root: string, io?: typeof stdio, search?: Search }} options
 * @returns {number}
 */
export function runHippoConsumerCheck({ root, io = stdio, search = captureSync }) {
  const problem = consumerProblem(root, search);
  if (problem !== undefined) {
    io.err(`FAIL: ${problem}\n`);
    return 1;
  }
  io.out("HIPPO consumer and worktree containment: PASS\n");
  return 0;
}
