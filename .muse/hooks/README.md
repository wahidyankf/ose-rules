# Native Policy Hooks

[Repository settings](../hooks.json) register the `agent-policy` adapter once for every `PreToolUse` event. The
registration runs the Node entry [muse-policy-hook.mjs](../../scripts/muse-policy-hook.mjs) through
[run-node.sh](../../scripts/run-node.sh). The entry forwards the original JSON payload to the maintained local endpoint
with `--harness muse`. Muse honors exit statuses and ignores Claude-style stdout JSON decisions, so the entry converts a
denial to stderr plus exit 2 and keeps an allow silent with exit 0. The registration uses a 30-second timeout and no
repository FERRET capture.

This directory keeps only configuration and this note; the logic and its regression live under `scripts/`.

## Contents

- [Adapter regression](../../scripts/muse-policy-hook.test.mjs) — Allow stays silent, every deny and failure explains on
  stderr.
