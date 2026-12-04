---
description: Indexes canonical agent and skill sources and repository tool policy
when_to_use: >-
  Use when locating canonical definitions or the repository-owned tool endpoint
---

# Canonical Agent Directory

- [`agents/`](../agents/README.md) contains canonical agent definitions, each declaring only a portable `tier`.
- [`skills/`](skills/README.md) contains canonical skill definitions, read directly by Muse, Codex, OpenCode, and
  Command Code. Claude Code reads only its generated `.claude/skills/` routes.
- The generated `agents/<id>/AGENT.md` adapters under this directory are read as project subagents only by Muse. They
  are machine-local: each machine generates them and Git ignores them. No other harness reads that tree: Claude Code
  reads `.claude/agents/`, Codex `.codex/agents/*.toml`, OpenCode `.opencode/agents/`, Command Code
  `.commandcode/agents/`, and Pi `.pi/agents/`, all machine-local too. The `model:` and `effort:` values come from the
  `muse` profile's tier mapping of the canonical `tier`, or from this machine's local override, never authored content.
- [`agent-policy.json`](agent-policy.json) declares protected and permitted paths for the repository-owned
  [`agent-policy-hook.sh`](../scripts/agent-policy-hook.sh). Pi reaches the same hook through
  [`.pi/extensions/agent-policy.js`](../.pi/extensions/agent-policy.js), and OpenCode through
  [`.opencode/plugins/agent-policy.ts`](../.opencode/plugins/agent-policy.ts). Security and resource obligations remain
  in governance.
