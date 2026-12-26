# Script Libraries

Logic that the Node entries in `scripts/` share or hold. Each entry file stays thin: it resolves the repository root and
calls one function here. Each module's tests sit beside its entry, in the parent directory.

- `process.mjs`: child-process runs, the Git selector list, and the stream writers. Every entry uses it.
- `check-complete.mjs`: the complete local gate over the change since origin/main.
- `remote-dispatch-refusal.mjs`: the remote-dispatch contract phrases and placement.
- `hippo-consumer.mjs`: the HIPPO consumer and contained-worktree rule.
- `tracked-paths.mjs`: the forbidden-path guard over a copy of the Git index.
- `format-staged.mjs`: the formatter for the staged paths the gate selects.
- `shell-lint.mjs`: the pinned ShellCheck and shfmt run over tracked shell files.
- `task-state-due.mjs`: the task-state compaction report: due folders, reasons, and the throttle marker.
- `generate-local-adapters.mjs`: the bounded adapter generation that never fails its caller.
- `muse-policy-hook.mjs`: the Muse PreToolUse adapter: the payload to the endpoint and its exit status.
- `command-code-policy-hook.mjs`: the Command Code adapter: the native payload mapped and sent to its policy delegate.
