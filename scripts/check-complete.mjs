// The complete local gate over the change since origin/main. The logic lives in scripts/lib/check-complete.mjs.
import path from "node:path";
import { runCompleteGate } from "./lib/check-complete.mjs";

process.exitCode = runCompleteGate({ env: process.env, root: path.resolve(import.meta.dirname, "..") });
