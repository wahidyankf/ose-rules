// This repository endpoint owns secret classification. Global transports never import this module.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** @typedef {Record<string, unknown>} Dict */
/**
 * The repository's secret policy: the globs it protects and the files it exempts.
 * @typedef {object} Policy
 * @property {string[]} protected_paths
 * @property {string[]} allowed_paths
 */

/** A protected directory is written with this suffix, which covers every path beneath it. */
const DIRECTORY_SUFFIX = "/**";
/** A recursive glob segment matches any number of directories, including none. */
const RECURSIVE_SEGMENT = "**/";
/** The two-character recursive wildcard. */
const RECURSIVE_WILDCARD = "**";

/**
 * @param {unknown} value
 * @returns {value is Dict}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
 * @param {unknown} value
 * @returns {value is unknown[]}
 */
function isList(value) {
  return Array.isArray(value);
}
/**
 * @param {unknown} value
 * @returns {value is Policy}
 */
function isPolicy(value) {
  return (
    isRecord(value) &&
    ["protected_paths", "allowed_paths"].every((key) => {
      const entries = value[key];
      return isList(entries) && entries.every((entry) => typeof entry === "string");
    })
  );
}
/**
 * @param {string} reason
 * @returns {Dict}
 */
function deny(reason) {
  return {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  };
}
/**
 * Compiles one protected or allowed glob into a case-insensitive pattern anchored at both ends. A protected glob
 * matches by code point and Unicode case folding, so it fails closed on spellings a filesystem may treat as one name.
 * An allowed glob keeps the narrower matching, so an exemption never widens.
 * @param {string} glob
 * @param {"protected" | "allowed"} kind
 * @returns {RegExp}
 */
function pattern(glob, kind) {
  const directory = glob.endsWith(DIRECTORY_SUFFIX);
  const body = directory ? glob.slice(0, -DIRECTORY_SUFFIX.length) : glob;
  let result = "^";
  for (let i = 0; i < body.length; i++) {
    if (body.slice(i, i + RECURSIVE_SEGMENT.length) === RECURSIVE_SEGMENT) {
      result += "(?:.*/)?";
      i += RECURSIVE_SEGMENT.length - 1;
    } else if (body.slice(i, i + RECURSIVE_WILDCARD.length) === RECURSIVE_WILDCARD) {
      result += ".*";
      i += RECURSIVE_WILDCARD.length - 1;
    } else if (body[i] === "*") {
      result += "[^/]*";
    } else if (body[i] === "?") {
      result += "[^/]";
    } else {
      result += (body[i] ?? "").replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
    }
  }
  const flags = kind === "protected" ? "iu" : "i";
  return new RegExp(`${result}${directory ? "(?:/.*)?" : ""}$`, flags);
}
/**
 * The path with every symbolic link of its existing ancestors resolved.
 * @param {string} target
 * @returns {string}
 */
function physical(target) {
  let parent = target;
  while (!existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) {
      return target;
    }
    parent = next;
  }
  return path.resolve(realpathSync(parent), path.relative(parent, target));
}
/**
 * Joins POSIX line continuations for the metadata check. Leave newlines inside single quotes, after an escaped
 * backslash, or in potential comments alone so they cannot hide a command separator.
 * @param {string} command
 * @returns {string}
 */
function metadataLine(command) {
  if (!command.includes("\\\n")) {
    return command;
  }
  /** @type {"'" | '"' | undefined} */
  let quote;
  let line = "";
  for (let index = 0; index < command.length; index++) {
    const char = command[index] ?? "";
    const next = command[index + 1];
    if (quote === undefined && char === "#") {
      return command;
    }
    if (char === "\\" && quote !== "'") {
      if (next === "\n") {
        index++;
        continue;
      }
      if (next !== undefined && (quote === undefined || ['"', "\\", "$", "`"].includes(next))) {
        line += char + next;
        index++;
        continue;
      }
    }
    if (char === quote) {
      quote = undefined;
    } else if (quote === undefined && (char === "'" || char === '"')) {
      quote = char;
    }
    line += char;
  }
  return quote === undefined ? line : command;
}
/** Options that make git read a file, or a stream of names, so the metadata carve-out cannot cover them. */
const FILE_READING_OPTIONS = ["exclude-from", "exclude-per-directory", "pathspec-from-file", "stdin"];
/** A git metadata command: its arguments run to a separator, a redirection, a substitution, or a newline. */
const METADATA_COMMAND =
  /^[ \t]*(?:rtk[ \t]+)?(?:\/[-\w/.]+\/)?git[ \t]+(?:check-ignore|ls-files|status)\b(?<argumentsText>[^\n;&|<>`$()]*)$/u;
/** A git metadata command by its head, so an expansion glued to its subcommand word still counts as one. */
const METADATA_HEAD = /^[ \t]*(?:rtk[ \t]+)?(?:\/[-\w/.]+\/)?git[ \t]+(?:check-ignore|ls-files|status)/u;
/** Characters a shell expands when they are not quoted. */
const METADATA_EXPANSION_CHARACTERS = new Set(["$", "`", "*", "?", "[", "]", "{", "}", "!", "^", "#"]);
/** Characters that end one shell word, so a tilde after them starts a home directory expansion. */
const SHELL_WORD_END = /[\s;&|()<>]/u;
/**
 * The spellings of one candidate that a normalising filesystem may treat as the same name.
 * @param {string} candidate
 * @returns {string[]}
 */
function spellings(candidate) {
  return [...new Set([candidate, candidate.normalize("NFC"), candidate.normalize("NFD")])];
}
/**
 * The root with its symbolic links resolved, or the root itself when it cannot be resolved.
 * @param {string} target
 * @returns {string}
 */
function realpathOrSelf(target) {
  try {
    return realpathSync(target);
  } catch {
    return target;
  }
}
/**
 * True when no argument of a metadata command makes git read a file, under any spelling git accepts.
 * @param {string} argumentsText
 * @returns {boolean}
 */
function metadataArgumentsAreSafe(argumentsText) {
  return argumentsText
    .split(/[ \t]+/u)
    .map((token) => token.replaceAll(/["'\\]/gu, ""))
    .filter(Boolean)
    .every((token) => {
      // A plain word is a pathspec, which filters names and reveals no content.
      if (token === "--" || !token.startsWith("-")) {
        return true;
      }
      if (token.startsWith("--")) {
        // Git accepts any unambiguous prefix of a long option, so a prefix of a file-reading option is refused too.
        const name = token.slice("--".length).split("=")[0] ?? "";
        return !FILE_READING_OPTIONS.some((option) => option.startsWith(name));
      }
      // The short exclude-file option is an uppercase X, and it may sit in a cluster such as -oX.
      return !(token.slice(1).split("=")[0] ?? "").includes("X");
    });
}
/**
 * True when a list of compiled globs matches any spelling of one candidate path.
 * @param {RegExp[]} patterns
 * @param {string} text
 * @returns {boolean}
 */
function matchesAny(patterns, text) {
  return spellings(text).some((spelled) => patterns.some((glob) => glob.test(spelled)));
}
/**
 * True when a shell command is a git metadata command whose arguments cannot make git read a file.
 * @param {string} command
 * @returns {boolean}
 */
function isMetadataCommand(command) {
  const metadata = METADATA_COMMAND.exec(metadataLine(command));
  return metadata !== null && metadataArgumentsAreSafe(metadata.groups?.argumentsText ?? "");
}
/**
 * True when a shell command has an expansion that is not single-quoted: a parameter, a substitution, a glob, a brace,
 * or a leading tilde. Single quotes are literal, and a double-quoted parameter or substitution still expands.
 * @param {string} command
 * @returns {boolean}
 */
function hasExpansion(command) {
  /** @type {"'" | '"' | undefined} */
  let quote;
  let previous = " ";
  for (let index = 0; index < command.length; index++) {
    const char = command[index] ?? "";
    if (quote === "'") {
      if (char === "'") {
        quote = undefined;
      }
    } else if (char === "\\") {
      index++;
    } else if (quote === '"') {
      if (char === '"') {
        quote = undefined;
      } else if (char === "$" || char === "`") {
        return true;
      }
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (METADATA_EXPANSION_CHARACTERS.has(char)) {
      return true;
    } else if (char === "~" && (SHELL_WORD_END.test(previous) || previous === "=" || previous === ":")) {
      return true;
    }
    previous = char;
  }
  return false;
}
/**
 * True when a git metadata command has an unquoted or double-quoted expansion anywhere in it, so a file-reading option
 * could be named only at run time.
 * @param {string} command
 * @returns {boolean}
 */
function metadataCarriesExpansion(command) {
  return METADATA_HEAD.test(metadataLine(command)) && hasExpansion(command);
}
/**
 * Decides whether one invocation touches a protected path. The result is a refusal, or nothing when it may run.
 * @param {unknown} payload
 * @param {unknown} policy
 * @param {string} root
 * @param {string} [effectKind]
 * @returns {Dict | undefined}
 */
export function decide(payload, policy, root, effectKind = "dereference") {
  if (!["namespace", "dereference"].includes(effectKind)) {
    return deny("Invalid repository effect kind; tool refused.");
  }
  if (!isRecord(payload) || typeof payload.tool_name !== "string" || !isRecord(payload.tool_input)) {
    return deny("Invalid repository policy invocation; tool refused.");
  }
  if (!isPolicy(policy)) {
    return deny("Repository secret policy is invalid; tool refused.");
  }
  const input = payload.tool_input;
  const protectedPatterns = policy.protected_paths.map((glob) => pattern(glob, "protected"));
  const subtreePatterns = policy.protected_paths
    .filter((glob) => glob.endsWith(DIRECTORY_SUFFIX))
    .map((glob) => pattern(glob, "protected"));
  const filePatterns = policy.protected_paths
    .filter((glob) => !glob.endsWith(DIRECTORY_SUFFIX))
    .map((glob) => pattern(glob, "protected"));
  const allowedPatterns = policy.allowed_paths.map((glob) => pattern(glob, "allowed"));
  const realRoot = realpathOrSelf(root);
  /**
   * @param {string} target
   * @returns {boolean}
   */
  const blocked = (target) => {
    const workdir = input.workdir ?? root;
    if (typeof workdir !== "string") {
      // oxlint-disable-next-line unicorn/prefer-type-error -- a plain Error, as the guard always throws
      throw new Error("Invalid working directory");
    }
    const absolute = path.resolve(workdir, target);
    // Only the endpoint may supply validated internal namespace effects. Raw native/CLI calls dereference.
    const effect =
      effectKind === "namespace"
        ? path.resolve(physical(path.dirname(absolute)), path.basename(absolute))
        : physical(absolute);
    const candidates = [
      target,
      path.relative(root, absolute),
      path.relative(root, effect),
      path.relative(realRoot, effect),
    ];
    return candidates.some(
      (candidate) =>
        matchesAny(subtreePatterns, candidate) ||
        (matchesAny(filePatterns, candidate) && !allowedPatterns.some((glob) => glob.test(candidate)))
    );
  };
  if (input.include_ignored_files === true && protectedPatterns.length > 0) {
    return deny("Repository secret policy refuses searches that include ignored files.");
  }
  for (const target of [
    payload.requested_path,
    payload.target_path,
    input.file_path,
    input.path,
    input.relative_path,
  ]) {
    if (typeof target === "string" && blocked(target)) {
      return deny("Repository secret policy refuses this protected path.");
    }
  }
  if (payload.tool_name === "Bash") {
    const { command } = input;
    if (typeof command !== "string") {
      return deny("Invalid shell invocation; tool refused.");
    }
    // Metadata reveals filenames only. Chaining, redirection, substitution, quoting, or a file-reading option ends
    // this carve-out, so every argument is a plain word the shell cannot rewrite.
    if (metadataCarriesExpansion(command)) {
      return deny("Repository secret policy refuses expansions in a git metadata command; tool refused.");
    }
    if (isMetadataCommand(command)) {
      return;
    }
    // Check literal references in quoted snippets and assignments, plus conservative shell-escape spellings.
    // Keep the literal view to protect names containing a real backslash; remove line continuations before splitting.
    const literal = command.replaceAll(/["']/gu, "");
    const unescaped = literal.replaceAll("\\\n", "").replaceAll("\\", "");
    const references = new Set([literal, unescaped]);
    if (
      [...references].some((text) =>
        text
          .split(/[\s;|&()=<>`,]+/u)
          .filter(Boolean)
          .some((token) => blocked(token))
      )
    ) {
      return deny("Repository secret policy refuses shell references to protected paths.");
    }
  }
}
/**
 * Runs the guard as a command: reads one payload and the repository policy, and writes at most one refusal.
 * @returns {void}
 */
function main() {
  /** @type {Dict | undefined} */
  let result;
  try {
    // The root is taken from this file's resolved path, so a symlink to it elsewhere still finds its own checkout.
    const root = realpathSync(path.resolve(path.dirname(realpathSync(process.argv[1] ?? ".")), ".."));
    result = decide(
      JSON.parse(readFileSync(0, "utf8")),
      JSON.parse(readFileSync(path.resolve(root, ".agents/agent-policy.json"), "utf8")),
      root
    );
  } catch {
    result = deny("Repository secret policy could not be loaded; tool refused.");
  }
  if (result) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  }
}
/**
 * True when Node was asked to run this file. Node reports the path it was given without resolving symlinks, while
 * import.meta.url is resolved, so the given path is resolved before the comparison.
 * @returns {boolean}
 */
function isEntryPoint() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}
if (isEntryPoint()) {
  main();
}
