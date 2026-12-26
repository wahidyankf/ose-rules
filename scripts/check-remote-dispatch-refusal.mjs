// Verifies the catalog's remote-dispatch target, refusal, and placement contract (RD-A2).
// The rules live in scripts/lib/remote-dispatch-refusal.mjs.
import path from "node:path";
import { runRemoteDispatchCheck } from "./lib/remote-dispatch-refusal.mjs";

process.exitCode = runRemoteDispatchCheck({ root: path.resolve(import.meta.dirname, "..") });
