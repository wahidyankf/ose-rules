// Checks the direction rule of the Diagrams convention over the tracked Markdown, through the rule in
// scripts/lib/mermaid-direction.mjs. The mermaid-direction gate runs this at the pull-request surface.
import path from "node:path";
import { runMermaidDirection } from "./lib/mermaid-direction.mjs";

const root = path.resolve(import.meta.dirname, "..");
const result = runMermaidDirection(root);
process.stdout.write(result.stdout);
process.exitCode = result.exitCode;
