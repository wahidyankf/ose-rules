// The leaf's inputs: the command-line arguments, the text and name lists it stages, and the hard links or copies that
// give the scanner one directory of every input.
import { accessSync, constants, copyFileSync, linkSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertCount, osName, readAll, scanError } from "./scan.mjs";
import { byteString, bytesOf, splitNul, utf8ByteString } from "./text.mjs";

/** The surfaces the leaf accepts: the closed set the gate names them by. */
export const SURFACES = new Set(["baseline", "diff", "commit", "ref", "pull-request", "release", "logs"]);
const VALUE_FLAGS = new Set(["--surface", "--terms", "--text", "--file", "--file-list", "--names-list"]);
const FLAG_PAIR = 2;
const NEWLINE_BYTES = Buffer.from("\n");
const NUL_CHARACTER = "\0";
const DEFAULT_SURFACE_LABEL = "input";

/**
 * One argument of the leaf. A text arrives as a Buffer when a caller passes bytes it read from Git.
 * @typedef {string | Buffer} Argument
 */

/**
 * The state of one argument pass: the surface and term set it names, the inputs it adds, and how many texts and name
 * lists it has staged.
 * @typedef {{
 *   inputs: import("./screen.mjs").Input[],
 *   namesCount: number,
 *   surface: string,
 *   termsFile: string,
 *   textCount: number,
 * }} Pass
 */

/**
 * The text of an argument that names something, such as a surface or a path.
 * @param {Argument | undefined} value
 * @returns {string}
 */
function textOf(value) {
  if (value === undefined) {
    return "";
  }
  return typeof value === "string" ? value : value.toString("utf8");
}

/**
 * The bytes of a text argument.
 * @param {Argument | undefined} value
 * @returns {Buffer}
 */
function bytesArgument(value) {
  if (value === undefined) {
    return Buffer.alloc(0);
  }
  return typeof value === "string" ? Buffer.from(value, "utf8") : value;
}

/**
 * Resolves a path against the scope's directory, as the shell resolves a relative path against its working directory.
 * @param {string} cwd
 * @param {string} file
 * @returns {string}
 */
export function resolveIn(cwd, file) {
  return path.resolve(cwd, file);
}

/**
 * Tells whether a path can be read.
 * @param {string} file
 * @returns {boolean}
 */
export function isReadable(file) {
  try {
    accessSync(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The surface a text input is labelled with: the surface named so far, or the generic input label before one is named.
 * @param {string} surface
 * @returns {string}
 */
function surfaceLabel(surface) {
  return surface === "" ? DEFAULT_SURFACE_LABEL : surface;
}

/**
 * Stages a text argument as a file under the work directory, with a newline after it, as the shell's printf did.
 * @param {Pass} pass
 * @param {{ work: string }} context
 * @param {Argument | undefined} value
 */
function addText(pass, context, value) {
  pass.textCount += 1;
  const file = path.join(context.work, `text-${pass.textCount}`);
  writeFileSync(file, Buffer.concat([bytesArgument(value), NEWLINE_BYTES]));
  const label = `<${surfaceLabel(pass.surface)}-text-${pass.textCount}>`;
  pass.inputs.push({ file, label: utf8ByteString(label) });
}

/**
 * Adds a file the scan reads in place, after checking that it can be read.
 * @param {Pass} pass
 * @param {{ scope: import("./scan.mjs").Scope }} context
 * @param {string} file
 */
function addFile(pass, context, file) {
  if (!isReadable(resolveIn(context.scope.cwd, file))) {
    scanError("input file is not readable");
  }
  pass.inputs.push({ file, label: utf8ByteString(file) });
}

/**
 * Reads a NUL-delimited list of files and adds each entry as an input. An entry that is not readable refuses the scan,
 * and so does a list that does not yield every entry it holds.
 * @param {Pass} pass
 * @param {{ scope: import("./scan.mjs").Scope }} context
 * @param {string} listFile
 */
function addFileList(pass, context, listFile) {
  const { scope } = context;
  const file = resolveIn(scope.cwd, listFile);
  if (!isReadable(file)) {
    scanError("input list is not readable");
  }
  const { records, tail } = splitNul(byteString(readFileSync(file)));
  const entries = tail === "" ? records : [...records, tail];
  let seen = 0;
  for (const entry of readAll(scope, "fileList", entries)) {
    seen += 1;
    if (entry !== "") {
      const name = osName(entry);
      if (!isReadable(resolveIn(scope.cwd, name))) {
        scanError("input file is not readable");
      }
      pass.inputs.push({ file: name, label: entry });
    }
  }
  assertCount(seen, records.length, "the input list ends before its last entry");
}

/**
 * Stages a names list as one text input, with each NUL byte of the list read as a newline. An empty list is no input.
 * @param {Pass} pass
 * @param {{ scope: import("./scan.mjs").Scope, work: string }} context
 * @param {string} listFile
 */
function addNamesList(pass, context, listFile) {
  const { scope, work } = context;
  const file = resolveIn(scope.cwd, listFile);
  if (!isReadable(file)) {
    scanError("names list is not readable");
  }
  let names;
  try {
    names = byteString(readFileSync(file)).split(NUL_CHARACTER).join("\n");
  } catch {
    scanError("cannot stage the names list");
  }
  pass.namesCount += 1;
  const staged = path.join(work, `names-${pass.namesCount}`);
  writeFileSync(staged, bytesOf(names));
  if (names.length > 0) {
    const label = `<${surfaceLabel(pass.surface)}-names-${pass.namesCount}>`;
    pass.inputs.push({ file: staged, label: utf8ByteString(label) });
  }
}

/**
 * Applies one flag and its value to the pass. An unknown flag refuses the scan.
 * @param {Pass} pass
 * @param {{ scope: import("./scan.mjs").Scope, work: string }} context
 * @param {string} flag
 * @param {Argument | undefined} value
 */
function applyFlag(pass, context, flag, value) {
  if (flag === "--surface") {
    pass.surface = textOf(value);
  } else if (flag === "--terms") {
    pass.termsFile = textOf(value);
  } else if (flag === "--text") {
    addText(pass, context, value);
  } else if (flag === "--file") {
    addFile(pass, context, textOf(value));
  } else if (flag === "--file-list") {
    addFileList(pass, context, textOf(value));
  } else if (flag === "--names-list") {
    addNamesList(pass, context, textOf(value));
  } else {
    scanError("unrecognized argument");
  }
}

/**
 * Parses the leaf's arguments in order. Each flag takes its value, a text becomes a staged file under the work
 * directory, and each list is read to its end. Every refusal here is a scan error.
 * @param {readonly Argument[]} argv
 * @param {{ scope: import("./scan.mjs").Scope, work: string, defaultTerms: string }} context
 * @returns {{ surface: string, termsFile: string, inputs: import("./screen.mjs").Input[] }}
 */
export function parseArguments(argv, context) {
  /** @type {Pass} */
  const pass = { inputs: [], namesCount: 0, surface: "", termsFile: context.defaultTerms, textCount: 0 };
  for (let index = 0; index < argv.length; index += FLAG_PAIR) {
    const flag = textOf(argv[index]);
    const value = argv[index + 1];
    if (VALUE_FLAGS.has(flag) && value === undefined) {
      scanError(`${flag} needs a value`);
    }
    applyFlag(pass, context, flag, value);
  }
  if (pass.surface === "") {
    scanError("--surface is required");
  }
  if (!SURFACES.has(pass.surface)) {
    scanError("unsupported surface");
  }
  if (pass.inputs.length === 0) {
    scanError("no outbound input was given");
  }
  return { inputs: pass.inputs, surface: pass.surface, termsFile: pass.termsFile };
}

/**
 * Hard-links each input into one directory the scanner reads, or copies it where a link cannot be made.
 * @param {{ scope: import("./scan.mjs").Scope, work: string }} context
 * @param {readonly import("./screen.mjs").Input[]} inputs
 * @returns {string} the directory
 */
export function stageInputs(context, inputs) {
  const { scope, work } = context;
  const dir = path.join(work, "inputs");
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    scanError("cannot stage an outbound input for scanning");
  }
  for (const [index, input] of inputs.entries()) {
    const source = resolveIn(scope.cwd, input.file);
    const dest = path.join(dir, `input-${index}`);
    try {
      linkSync(source, dest);
    } catch {
      try {
        copyFileSync(source, dest);
      } catch {
        scanError("cannot stage an outbound input for scanning");
      }
    }
  }
  return dir;
}
