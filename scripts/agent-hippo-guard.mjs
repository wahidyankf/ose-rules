#!/usr/bin/env node
// PreToolUse guard: refuses compute verbs run outside one HIPPO boundary, in a repository that ships a pinned ./hippo.
// The payload arrives on standard input; a refusal is written to standard output, and silence allows the call.
import { readFileSync } from "node:fs";
import { runHippoGuard } from "./lib/hippo-guard.mjs";

/** The status a guard that cannot run exits with, so a refusal still stands. */
const FAILED_CLOSED = 2;

try {
  const result = runHippoGuard(readFileSync(0, "utf8"), process.cwd());
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.status;
} catch (error) {
  process.stderr.write(`agent-hippo-guard: ${String(error)}\n`);
  process.exitCode = FAILED_CLOSED;
}
