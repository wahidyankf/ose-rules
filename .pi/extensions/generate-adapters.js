// Generate this machine's agent adapters when a Pi session starts. The script reports its own failure as one warning
// and exits 0, and a session start never fails because of it.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Milliseconds the generator may run before a session start stops waiting for it. */
const GENERATOR_TIMEOUT_MS = 120_000;
const script = fileURLToPath(new URL("../../scripts/generate-local-adapters.sh", import.meta.url));

/**
 * Runs the generator with bash and resolves with its standard error, or rejects with the failure that ends its run.
 * @returns {Promise<{ stderr: string }>}
 */
function runGenerator() {
  return new Promise((resolve, reject) => {
    execFile("bash", [script], { timeout: GENERATOR_TIMEOUT_MS }, (failure, _stdout, stderr) => {
      if (failure) {
        reject(failure instanceof Error ? failure : new Error(String(failure)));
        return;
      }
      resolve({ stderr });
    });
  });
}

/**
 * Reads the standard error that a failed run carries, when the failure has one.
 * @param {unknown} error
 * @returns {string}
 */
function failedStderr(error) {
  if (error instanceof Error && "stderr" in error && typeof error.stderr === "string") {
    return error.stderr;
  }
  return "";
}

/**
 * @param {{ on: (name: string, handler: (event: unknown, ctx: { hasUI: boolean, ui: { notify: (message: string, level: string) => void } }) => Promise<void>) => void }} pi
 */
export default function generateAdapters(pi) {
  pi.on("session_start", async (_event, ctx) => {
    /** @type {string} */
    let warning;
    try {
      const { stderr } = await runGenerator();
      warning = stderr.trim();
    } catch (error) {
      warning = failedStderr(error).trim();
    }
    if (warning && ctx.hasUI) {
      ctx.ui.notify(warning, "warning");
    }
  });
}
