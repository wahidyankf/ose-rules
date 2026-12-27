// Generate this machine's agent adapters when OpenCode loads this project and when it creates a session here. The script
// bounds its own wait, reports its failure as one warning, and exits 0, so nothing here waits for it.
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const wrapper = fileURLToPath(new URL("../../scripts/run-node.sh", import.meta.url));
const entry = fileURLToPath(new URL("../../scripts/generate-local-adapters.mjs", import.meta.url));

interface Events {
  readonly subscribe: (filter: { readonly types: readonly string[] }) => AsyncIterable<unknown>;
}

// Writes one warning line to the host's error stream.
function warn(message: string): void {
  process.stderr.write(`${message}\n`);
}

const generateAdaptersPlugin = {
  id: "generate-adapters",
  setup: async ({ event }: { readonly event: Events }): Promise<void> => {
    let running = false;
    // Starts one detached run and returns at once. The run's outcome is one warning, or none, and it clears the flag.
    const generate = (): void => {
      // A request that arrives while one run is active is dropped, because that run reads the same files.
      if (running) {
        return;
      }
      running = true;
      let standardError = "";
      let finished = false;
      const finish = (warning: string): void => {
        if (finished) {
          return;
        }
        finished = true;
        running = false;
        if (warning !== "") {
          warn(warning);
        }
      };
      try {
        const child = spawn("bash", [wrapper, entry], { stdio: ["ignore", "ignore", "pipe"] });
        // The listeners come before any use of the child's streams. When spawn hits EMFILE or ENFILE, Node returns a
        // child with no stderr stream and reports the failure as "error" on a later tick, so that event is the one warning.
        child.on("error", (failure: Readonly<Error>) => {
          finish(failure.message);
        });
        child.on("close", (code: number | null) => {
          const text = standardError.trim();
          if (text !== "") {
            finish(text);
            return;
          }
          finish(code === 0 ? "" : `Command failed: bash ${wrapper} ${entry}`);
        });
        // That case gives no stderr stream, so the view below admits its absence and the stream is read only when present.
        const streams: { readonly stderr?: Readable } = child;
        if (streams.stderr !== undefined) {
          streams.stderr.setEncoding("utf8");
          streams.stderr.on("data", (chunk: string) => {
            standardError += chunk;
          });
        }
      } catch (error: unknown) {
        finish(`warning: adapter generation failed: ${String(error)}`);
      }
    };
    // OpenCode can create a project's first session before it loads the project's plugins, so loading generates too.
    generate();
    // Each session-created event generates. A failure of the feed is one warning, and the watch does not restart.
    try {
      const events = event.subscribe({ types: ["session.created"] });
      // Maps each session event to the same constant, so an event of any value, null included, is one event to the feed.
      const sessionSignals = async function* sessionSignals(): AsyncGenerator<true> {
        for await (const _ of events) {
          yield true;
        }
      };
      const feed = Readable.from(sessionSignals());
      feed.on("data", () => {
        generate();
      });
      feed.on("error", (failure: unknown) => {
        warn(`warning: adapter generation stopped watching: ${String(failure)}`);
      });
    } catch (error: unknown) {
      warn(`warning: adapter generation stopped watching: ${String(error)}`);
    }
  },
};

export default generateAdaptersPlugin;
