// Reports the task state folders under local-tmp that are due for compaction, and always exits 0 so a hook that runs it
// never blocks anything. The usage and the logic live in scripts/lib/task-state-due.mjs.
import path from "node:path";
import { runTaskStateDue } from "./lib/task-state-due.mjs";

const FIRST_ARGUMENT = 2;

process.exitCode = runTaskStateDue({
  args: process.argv.slice(FIRST_ARGUMENT),
  root: path.resolve(import.meta.dirname, ".."),
});
