// This repository endpoint owns secret classification. Global transports never import this module.
// The guard's rule is in scripts/lib/secret-guard.mjs. This entry re-exports the decision for the endpoint and the
// tests, and runs the guard when Node runs this file.
import { isEntryPoint, runGuard } from "./lib/secret-guard.mjs";

export { decide, decideMain } from "./lib/secret-guard.mjs";

const [, entry = ""] = process.argv;
if (isEntryPoint(import.meta.url, entry)) {
  runGuard(entry);
}
