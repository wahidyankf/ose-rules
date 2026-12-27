// The public-safety gate: the logic lives in scripts/lib/public-safety/check.mjs. Its leaf is outbound-preflight.mjs.
import { runCheck } from "./lib/public-safety/check.mjs";

process.exitCode = await runCheck({ env: process.env, here: import.meta.dirname });
