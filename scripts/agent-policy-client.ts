// Native adapters transport decisions; destination repositories own their policy.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Milliseconds the router may run before the native call is refused. */
const ROUTER_TIMEOUT_MS = 15_000;
/** Bytes in one kibibyte. */
const KIBIBYTE = 1024;
/** Largest router output the transport accepts, in bytes. */
const ROUTER_OUTPUT_LIMIT = KIBIBYTE * KIBIBYTE;
/** The shell that runs the router script. */
const ROUTER_SHELL = "/bin/bash";

export interface PolicyPayload {
  readonly cwd: string;
  readonly tool_name: string;
  readonly tool_input: unknown;
}
export interface PolicyDecision {
  readonly hookSpecificOutput: {
    readonly permissionDecision: string;
    readonly permissionDecisionReason: string;
  };
}
export type Evaluator = (payload: PolicyPayload) => Promise<PolicyDecision | undefined>;
/** Test seams: the shell, the router script, and the time the router may run. */
export interface InvokeOptions {
  readonly router?: string;
  readonly shell?: string;
  readonly timeoutMs?: number;
}
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function isSerenaTool(name: string): boolean {
  // Native server keys preserve double separators; installed Serena names have single-underscore words.
  return /^mcp__serena__[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*$/u.test(name);
}
/**
 * The refusal a native call receives when the transport itself fails.
 * @returns {PolicyDecision}
 */
function refused(): PolicyDecision {
  return {
    hookSpecificOutput: {
      permissionDecision: "deny",
      permissionDecisionReason: "Native policy transport failed; tool refused.",
    },
  };
}
// The decision of a non-empty router answer. An answer that is not a decision is refused.
function answerOf(output: string): PolicyDecision {
  try {
    const result: unknown = JSON.parse(output);
    const details = isRecord(result) ? result.hookSpecificOutput : undefined;
    if (
      !isRecord(details) ||
      typeof details.permissionDecision !== "string" ||
      typeof details.permissionDecisionReason !== "string"
    ) {
      return refused();
    }
    return {
      hookSpecificOutput: {
        permissionDecision: details.permissionDecision,
        permissionDecisionReason: details.permissionDecisionReason,
      },
    };
  } catch {
    return refused();
  }
}
// The decision a router answer carries. An empty answer carries none, which the caller reads as no refusal.
function decisionOf(output: string): PolicyDecision | undefined {
  return output.trim() === "" ? undefined : answerOf(output);
}
export async function invokePolicy(
  payload: PolicyPayload,
  harness: string,
  scope: string,
  options: InvokeOptions = {}
): Promise<PolicyDecision | undefined> {
  return new Promise<PolicyDecision | undefined>((resolve) => {
    const router = options.router ?? fileURLToPath(new URL("agent-policy-router.sh", import.meta.url));
    const child = spawn(
      options.shell ?? ROUTER_SHELL,
      [router, "--scope", scope, "--harness", harness, "--session-cwd", payload.cwd],
      {
        cwd: payload.cwd,
        stdio: ["pipe", "pipe", "ignore"],
      }
    );
    let output = "";
    let failed = false;
    // Every refusal of the transport ends the call the same way, once.
    const refuse = (): void => {
      failed = true;
      child.kill("SIGKILL");
      resolve(refused());
    };
    const timer = setTimeout(refuse, options.timeoutMs ?? ROUTER_TIMEOUT_MS);
    child.stdout.on("data", (chunk: unknown) => {
      output += String(chunk);
      if (output.length > ROUTER_OUTPUT_LIMIT) {
        refuse();
      }
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolve(refused());
    });
    child.stdin.on("error", () => {
      failed = true;
    });
    child.once("close", (code: number | null) => {
      clearTimeout(timer);
      if (failed || code !== 0) {
        resolve(refused());
        return;
      }
      resolve(decisionOf(output));
    });
    child.stdin.end(JSON.stringify(payload));
  });
}
