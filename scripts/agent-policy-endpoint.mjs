// Repository policy endpoint, run by scripts/agent-policy-router.sh. The logic lives in
// scripts/lib/agent-policy-endpoint.mjs; this entry reads the command line and standard input.
import { readFileSync } from "node:fs";
import { endpointOutput } from "./lib/agent-policy-endpoint.mjs";

/** Index of the first user argument in process.argv, after the runtime and the script path. */
const ARGV_OFFSET = 2;

process.stdout.write(endpointOutput(process.argv[1], process.argv.slice(ARGV_OFFSET), () => readFileSync(0, "utf8")));
