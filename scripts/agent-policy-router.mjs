// Transport entry: the router's logic lives in scripts/lib/agent-policy-router.mjs. This file keeps its exports for
// importers and runs the command when Node starts it.
import { isEntryPoint, runRouterCli } from "./lib/agent-policy-router.mjs";

export * from "./lib/agent-policy-router.mjs";

if (isEntryPoint(import.meta.url)) {
  await runRouterCli();
}
