// The Muse PreToolUse adapter entry: reads the payload on standard input, and sets the exit status the harness honors.
// The logic lives in scripts/lib/muse-policy-hook.mjs.
import path from "node:path";
import { text } from "node:stream/consumers";
import { runMusePolicyHook } from "./lib/muse-policy-hook.mjs";

const FIRST_ARGUMENT = 2;

/**
 * Reads all of standard input as text. A closed standard input reads as empty, which the hook refuses.
 * @returns {Promise<string>}
 */
async function readStandardInput() {
  try {
    return await text(process.stdin);
  } catch {
    return "";
  }
}

// Standard input is read whole before any check, so a refusal on any path never leaves the caller writing into a closed
// pipe.
const payload = await readStandardInput();
process.exitCode = await runMusePolicyHook({
  args: process.argv.slice(FIRST_ARGUMENT),
  readStdin: () => payload,
  root: path.resolve(import.meta.dirname, ".."),
});
