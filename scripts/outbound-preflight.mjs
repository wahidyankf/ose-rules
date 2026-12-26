// The public-safety leaf that screens outbound content: the logic lives in scripts/lib/public-safety/preflight.mjs.
import path from "node:path";
import { runPreflightCli } from "./lib/public-safety/preflight.mjs";

const ARGV_START = 2;

process.exitCode = await runPreflightCli({
  argv: process.argv.slice(ARGV_START),
  cwd: process.cwd(),
  defaultTerms: path.join(import.meta.dirname, "public-safety", "shape-terms.txt"),
  env: process.env,
});
