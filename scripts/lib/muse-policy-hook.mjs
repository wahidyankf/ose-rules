// The Muse adapter: forwards a Muse PreToolUse payload to the repository policy endpoint. Muse honors exit statuses and
// ignores Claude-style stdout JSON decisions, so a denial becomes stderr plus exit 2 while an allow stays silent with
// exit 0. The logic is here; scripts/muse-policy-hook.mjs reads standard input and sets the status.
import path from "node:path";
import { capture, stdio, stripTrailingNewlines } from "./process.mjs";

const EXIT_ALLOW = 0;
const EXIT_DENY = 2;

/**
 * Runs one Muse hook invocation: validates its arguments and payload, asks the endpoint for a verdict, and converts
 * the verdict to a status. Every failure refuses the tool.
 * @param {{ root: string, args: readonly string[], readStdin: () => string | Promise<string>, io?: typeof stdio, run?: typeof capture }} options
 * @returns {Promise<number>}
 */
export async function runMusePolicyHook({ root, args, readStdin, io = stdio, run = capture }) {
  if (args.length !== 1 || args[0] !== "agent-policy") {
    io.err("Invalid Muse hook payload.\n");
    return EXIT_DENY;
  }
  const payload = stripTrailingNewlines(await readStdin());
  if (payload === "") {
    io.err("Empty Muse hook payload.\n");
    return EXIT_DENY;
  }
  const endpoint = await run("/bin/bash", [path.join(root, "scripts/agent-policy-hook.sh"), "--harness", "muse"], {
    input: payload,
  });
  if (endpoint.stderr !== "") {
    io.err(endpoint.stderr);
  }
  if (endpoint.status !== 0) {
    io.err("Repository policy endpoint failed; tool refused.\n");
    return EXIT_DENY;
  }
  const output = stripTrailingNewlines(endpoint.stdout);
  if (output === "") {
    return EXIT_ALLOW;
  }
  io.err(`${output}\n`);
  return EXIT_DENY;
}
