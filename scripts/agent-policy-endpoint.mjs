// Repository policy endpoint, run by scripts/agent-policy-router.sh. The logic lives in
// scripts/lib/agent-policy-endpoint.mjs; this entry reads the command line and standard input.
import { readFileSync } from "node:fs";
import { endpointOutput } from "./lib/agent-policy-endpoint.mjs";

/** Index of the first user argument in process.argv, after the runtime and the script path. */
const ARGV_OFFSET = 2;

// Standard input is read whole on every path, so a refusal never leaves the caller writing into a closed pipe. A read
// failure is raised only when the library asks for the input, where it refuses the call as it always did.
let input = "";
/** @type {Error | undefined} */
let inputFailure;
try {
  input = readFileSync(0, "utf8");
} catch (error) {
  inputFailure = error instanceof Error ? error : new Error(String(error));
}
process.stdout.write(
  endpointOutput(process.argv[1], process.argv.slice(ARGV_OFFSET), () => {
    if (inputFailure !== undefined) {
      throw inputFailure;
    }
    return input;
  })
);
