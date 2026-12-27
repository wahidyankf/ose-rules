// The Command Code policy adapter entry: maps a native pre-tool payload on standard input and runs the policy it names.
// The usage and the logic live in scripts/lib/command-code-policy-hook.mjs. The optional --hook-directory names the
// directory the registration runs from; the external layout uses commandcode/hooks.
import path from "node:path";
import { text } from "node:stream/consumers";
import { runCommandCodePolicyHook } from "./lib/command-code-policy-hook.mjs";

const FLAG = "--hook-directory";
const FLAG_ARGUMENTS = 2;

/**
 * Reads all of standard input as text. A closed standard input reads as empty, which the hook allows: the shell wrapper
 * read empty input through jq, which printed nothing, so no delegate ran and the status was 0.
 * @returns {Promise<string>}
 */
async function readStandardInput() {
  try {
    return await text(process.stdin);
  } catch {
    return "";
  }
}

const root = path.resolve(import.meta.dirname, "..");
const FIRST_ARGUMENT = 2;
const argv = process.argv.slice(FIRST_ARGUMENT);
const [first = "", directory = ""] = argv;
const flagged = first === FLAG && argv.length >= FLAG_ARGUMENTS;
process.exitCode = await runCommandCodePolicyHook({
  args: flagged ? argv.slice(FLAG_ARGUMENTS) : argv,
  hookDirectory: flagged ? path.resolve(directory) : path.join(root, ".commandcode/hooks"),
  readStdin: readStandardInput,
  root,
});
