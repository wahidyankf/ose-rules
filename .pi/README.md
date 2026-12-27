---
description: Indexes the repository-owned Pi extensions
when_to_use: Use when locating the Pi session hooks for this checkout
---

# Pi Binding

Pi reads root `AGENTS.md` and `.agents/skills/` natively. Its agent adapters are generated into `.pi/agents/` on each
machine and ignored by Git. Pi itself starts no agent from that directory: a subagent extension that the user installs
reads it.

Pi loads project extensions only from `.pi/extensions/` under the directory it was started in, and only in a project the
user trusts. A session started in a subdirectory loads none of these.

## Contents

- [Policy binding](extensions/agent-policy.js) — Checks every model tool call against the
  [repository endpoint](../scripts/agent-policy-hook.sh).
- [Adapter generation](extensions/generate-adapters.js) — Generates this machine's agent adapters at session start.

[Its test](../scripts/pi-agent-policy.test.mjs) runs in the `harness-adapters` gate. It does not prove that an installed
Pi loads the extension in a session.
