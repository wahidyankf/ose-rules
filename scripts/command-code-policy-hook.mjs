// The Command Code policy adapter entry: maps a native pre-tool payload on standard input and runs the policy it names.
// The usage and the logic live in scripts/lib/command-code-policy-hook.mjs. The scope comes from this file's own
// location and never from an argument, so no caller can choose the owner-repository scope. Any argument other than
// the one policy name is refused.
import path from "node:path";
import { text } from "node:stream/consumers";
import { runCommandCodePolicyHook } from "./lib/command-code-policy-hook.mjs";

const FIRST_ARGUMENT = 2;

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
process.exitCode = await runCommandCodePolicyHook({
  args: process.argv.slice(FIRST_ARGUMENT),
  hookDirectory: import.meta.dirname,
  readStdin: readStandardInput,
  root,
});
