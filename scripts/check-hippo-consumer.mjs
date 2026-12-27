// Verifies the catalog's own HIPPO consumer and contained-worktree rule.
// The logic lives in scripts/lib/hippo-consumer.mjs.
import path from "node:path";
import { runHippoConsumerCheck } from "./lib/hippo-consumer.mjs";

process.exitCode = runHippoConsumerCheck({ root: path.resolve(import.meta.dirname, "..") });
