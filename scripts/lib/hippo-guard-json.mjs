// Reads the hook payload the way the shell guard read it with jq. jq reads a sequence of JSON values, so every value
// is a document; a value that is neither an object nor null makes jq fail, and so does invalid JSON. jq's failure
// status is 5, and the guard exits with it, so a payload it cannot read is refused by the caller's own rule.

/** The status jq exits with on an error, which the guard passes on unchanged. */
export const JQ_ERROR_STATUS = 5;

/** A payload jq would refuse: the guard prints jq's message on standard error and exits with its status. */
export class PayloadError extends Error {
  name = "PayloadError";
}

const JSON_SPACE = new Set([" ", "\t", "\n", "\r"]);
const STRUCTURE = new Set(["{", "}", "[", "]", ",", ":", '"']);
const BACKSLASH = "\\";
/** The width of a backslash escape: the backslash and the character it escapes. */
const ESCAPE_WIDTH = 2;
const DELETE_CHARACTER = /\u{7F}/gu;

/**
 * Ends a JSON string that opens at the given index.
 * @param {string} text
 * @param {number} start - index of the opening quote
 * @returns {number} the index just past the closing quote
 */
function stringEnd(text, start) {
  let index = start + 1;
  while (index < text.length) {
    const character = text.charAt(index);
    if (character === '"') {
      return index + 1;
    }
    index += character === BACKSLASH ? ESCAPE_WIDTH : 1;
  }
  throw new PayloadError("jq: parse error: Unfinished string");
}

/**
 * Ends the JSON value that starts at the given index.
 * @param {string} text
 * @param {number} start
 * @returns {number} the index just past the value
 */
function valueEnd(text, start) {
  const first = text.charAt(start);
  if (first === '"') {
    return stringEnd(text, start);
  }
  if (first === "{" || first === "[") {
    let depth = 0;
    let index = start;
    while (index < text.length) {
      const character = text.charAt(index);
      if (character === '"') {
        index = stringEnd(text, index);
        continue;
      }
      if (character === "{" || character === "[") {
        depth += 1;
      } else if (character === "}" || character === "]") {
        depth -= 1;
      }
      index += 1;
      if (depth === 0) {
        return index;
      }
    }
    throw new PayloadError("jq: parse error: Unfinished JSON term");
  }
  let index = start;
  while (index < text.length && !JSON_SPACE.has(text.charAt(index)) && !STRUCTURE.has(text.charAt(index))) {
    index += 1;
  }
  if (index === start) {
    throw new PayloadError("jq: parse error: Invalid JSON text");
  }
  return index;
}

/** The bounds of the high surrogates and of the low surrogates. */
const HIGH_SURROGATE_FIRST = 55_296;
const HIGH_SURROGATE_LAST = 56_319;
const LOW_SURROGATE_FIRST = 56_320;
const LOW_SURROGATE_LAST = 57_343;
/** The character jq prints for a lone low surrogate. */
const REPLACEMENT_CHARACTER = "\u{FFFD}";

/**
 * Repairs the surrogates of one string as jq reads them. A high surrogate that is not followed by a low one is an
 * error;
 * a lone low surrogate becomes the replacement character. Iterating the text by code point leaves a lone surrogate as a
 * character of its own, and a surrogate pair as one character.
 * @param {string} text
 * @returns {string}
 */
function repairSurrogates(text) {
  let repaired = "";
  for (const character of text) {
    const code = Number(character.codePointAt(0));
    if (code >= HIGH_SURROGATE_FIRST && code <= HIGH_SURROGATE_LAST) {
      throw new PayloadError("jq: parse error: Invalid surrogate pair escape");
    }
    repaired += code >= LOW_SURROGATE_FIRST && code <= LOW_SURROGATE_LAST ? REPLACEMENT_CHARACTER : character;
  }
  return repaired;
}

/**
 * A parsed value with its strings and keys repaired as jq reads them.
 * @param {unknown} value
 * @returns {unknown}
 */
function repairValue(value) {
  if (typeof value === "string") {
    return repairSurrogates(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => repairValue(item));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [repairSurrogates(key), repairValue(item)]));
  }
  return value;
}

/**
 * Parses one JSON value.
 * @param {string} source
 * @returns {unknown}
 */
function parseValue(source) {
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(source);
  } catch {
    throw new PayloadError("jq: parse error: Invalid JSON text");
  }
  return repairValue(value);
}

/**
 * Reads every JSON document in a text, in order. Whitespace separates documents, as jq reads them.
 * @param {string} text
 * @returns {unknown[]}
 */
export function readDocuments(text) {
  const documents = [];
  let index = 0;
  for (;;) {
    while (index < text.length && JSON_SPACE.has(text.charAt(index))) {
      index += 1;
    }
    if (index >= text.length) {
      return documents;
    }
    const end = valueEnd(text, index);
    documents.push(parseValue(text.slice(index, end)));
    index = end;
  }
}

/**
 * The name of a value's type, as jq's errors name it.
 * @param {unknown} value
 * @returns {string}
 */
function typeName(value) {
  if (Array.isArray(value)) {
    return "array";
  }
  if (typeof value === "string") {
    return "string";
  }
  if (typeof value === "number") {
    return "number";
  }
  return "boolean";
}

/**
 * The field a jq filter `.name` yields from a document: null reads as null, an object as its member, and any other
 * value is an error.
 * @param {unknown} value
 * @param {string} name
 * @returns {unknown}
 */
export function field(value, name) {
  if (value === null) {
    return null;
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    return Object.hasOwn(value, name) ? Reflect.get(value, name) : null;
  }
  throw new PayloadError(`jq: error: Cannot index ${typeName(value)} with "${name}"`);
}

/**
 * A JSON string as jq prints it inside a structure: DEL is written as an escape, which JSON.stringify leaves raw.
 * @param {string} text
 * @returns {string}
 */
function quoted(text) {
  return JSON.stringify(text).replaceAll(DELETE_CHARACTER, `${BACKSLASH}u007f`);
}

/**
 * A value as jq pretty-prints it inside a structure: strings are quoted, and nothing else is.
 * @param {unknown} value
 * @param {number} depth
 * @returns {string}
 */
function pretty(value, depth) {
  if (typeof value === "string") {
    return quoted(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]";
    }
    const inner = value.map((item) => "  ".repeat(depth + 1) + pretty(item, depth + 1));
    return `[\n${inner.join(",\n")}\n${"  ".repeat(depth)}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      return "{}";
    }
    const inner = entries.map(([key, item]) => `${"  ".repeat(depth + 1) + quoted(key)}: ${pretty(item, depth + 1)}`);
    return `{\n${inner.join(",\n")}\n${"  ".repeat(depth)}}`;
  }
  return String(value);
}

/**
 * The text jq -r prints for a value: a string as it is, and any other value as pretty-printed JSON.
 * @param {unknown} value
 * @returns {string}
 */
function printed(value) {
  return typeof value === "string" ? value : pretty(value, 0);
}

/**
 * The output of `.name // empty` for one value: nothing for null and false, otherwise the printed text.
 * @param {unknown} value
 * @returns {string[]}
 */
export function alternative(value) {
  if (value === null || value === false) {
    return [];
  }
  return [printed(value)];
}

/**
 * The text jq -r writes for a list of outputs, one line each, before the command substitution that reads it.
 * @param {string[]} outputs
 * @returns {string}
 */
export function joinOutputs(outputs) {
  return outputs.map((output) => `${output}\n`).join("");
}
