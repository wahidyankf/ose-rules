# Native Policy Hooks

[Repository settings](../settings.json) register the `agent-policy` selector once for native shell, read, multi-read,
list, write, edit, search and glob tools. The registration runs the Node entry
[command-code-policy-hook.mjs](../../scripts/command-code-policy-hook.mjs) through
[run-node.sh](../../scripts/run-node.sh). The entry forwards the original JSON payload to the maintained local router
with `--scope local --harness commandcode`; repository policy decides destination ownership and admission. The
registration uses `failClosed`, a 30-second timeout and no repository FERRET capture.

This directory keeps only configuration and this note; the logic and its regressions live under `scripts/`.

## Contents

- [Selector regression](../../scripts/command-code-selector.test.mjs) — Synthetic native payload, local ownership and
  forwarding checks.
- [Git fixture isolation regression](../../scripts/command-code-git-fixture-isolation.test.mjs) — Checks native
  Git-local environment purge, physical fixture ownership, and unchanged disposable parent config, index and HEAD.

The existing native check runs the regression. Passing synthetic checks does not prove installed CLI discovery or live
enforcement. Global capture and approval configuration are separate workstation sources.
