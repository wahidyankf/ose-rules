// Lints and format-checks every tracked shell file with the pinned ShellCheck and shfmt (contract rule C16).
// The logic lives in scripts/lib/shell-lint.mjs.
import path from "node:path";
import { runShellLint } from "./lib/shell-lint.mjs";

process.exitCode = runShellLint({ env: process.env, root: path.resolve(import.meta.dirname, "..") });
