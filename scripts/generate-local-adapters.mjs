// Generates this machine's agent adapters, bounded and never failing its caller. Git hooks, the npm prepare step, and
// harness session starts run it through scripts/run-node.sh. The logic lives in scripts/lib/generate-local-adapters.mjs.
import path from "node:path";
import { runGenerateLocalAdapters } from "./lib/generate-local-adapters.mjs";

process.exitCode = await runGenerateLocalAdapters({
  env: process.env,
  root: path.resolve(import.meta.dirname, ".."),
});
