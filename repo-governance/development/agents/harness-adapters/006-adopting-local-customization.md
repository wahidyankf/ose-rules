---
description: >-
  Lists the rules and tested template files for machine-local agent adapters, local configuration, and local agent
  context, with what an adopter changes and how the adoption is proven.
when_to_use: >-
  Use after a user asks to adopt machine-local agent adapters, per-person model overrides, or local agent context.
---

# Adopting Local Customization

Run this inside [Adopt Artifact](../../../workflows/adoption/adopt-artifact.md): resolve the source commit first, then
read the target's instructions. Every template is a file this catalog runs and tests, so copy it from that commit and
adapt the copy.

## The Rules

Under `repo-governance/`:

- `development/agents/harness-adapters.md` and its modules `003`, `004`, this one, and, for Pi, `005`
- `conventions/structure/value-homes.md`, `local-configuration.md`, and `local-agent-context.md`
- `workflows/maintenance/use-local-context.md`
- `development/workflow/resource-aware-development/004-remote-dispatch.md`, only where the target dispatches work
- the surface rules below, which permit the guard before a commit

## The Guard Before a Commit

A rule that holds only formatting before a commit forbids this family's guard. The exception is in
[Surface Placement](../../quality/checks/test-and-gate-contract/002-surface-placement.md#c6-what-each-surface-holds),
rule C6, and [Automated Quality Gates](../../quality/checks/automated-quality-gates.md). A target that keeps formatting
only runs the guard in its pull-request gate alone and says so.

Wire one gate entry for both surfaces:

- the pre-commit allowed list, `gates.wiring.local-surfaces.pre-commit`, names it beside the formatter; and
- the pull-request workflow runs it by name, as a `--entry` of one job. An entry that no job names never runs there.

## The Templates

| Template                                                             | The adopter changes                                         |
| -------------------------------------------------------------------- | ----------------------------------------------------------- |
| `repo-config.local.example.yml`                                      | its tiers, agents, and profiles; models stay fake           |
| `agent-context.local.example.yml`                                    | entry names and notes; every value stays fake               |
| `scripts/generate-local-adapters.mjs` and `.test.mjs`                | its generator, resource boundary, and manual command        |
| `scripts/check-tracked-paths.mjs` and `.test.sh`                     | its guard command, template name, and refused paths         |
| `.husky/post-merge`, `.husky/post-checkout`, the `prepare` script    | its Git hook manager and install step                       |
| each harness's session-start entry or plugin                         | only the harnesses the target supports                      |
| `.pi/extensions/agent-policy.js`, `scripts/pi-agent-policy.test.mjs` | its policy endpoint, the endpoint's files, and `.gitignore` |
| `scripts/check-remote-dispatch-refusal.mjs` and `.test.sh`           | its module paths and required phrases                       |

The session-start entries are in `.claude/settings.json`, `.codex/hooks.json`, `.commandcode/settings.json`, and
`.muse/hooks.json`, and the plugins are `.opencode/plugins/generate-adapters.ts` and
`.pi/extensions/generate-adapters.js`. Merge an entry into a settings file; never replace the file.

Configuration is copied by meaning, not by file: `harness.machine-local`, `context`, the profile keys, the staged-path
guard and its gate entry from `repo-config.yml`, the `.gitignore` blocks, and the formatter and linter ignores. The
guard allows only exact paths in `allowed`; its script also allows the `.env.example` template beside each consumer.

Beside the environment, secret, local-file, and adapter-folder patterns, the template list refuses these, each at the
root and nested:

- `hippo.local.json`
- `.claude/settings.local.json`
- `.commandcode/settings.local.json`
- `.commandcode/taste/**`
- `.serena/**`, with the tracked `.serena/project.yml` and `.serena/README.md` named in `allowed`
- `.rhino-adapter-transaction-*/**`

Check the guard list against the target's own documents and tools, per
[Machine-Local Agent Adapters](003-machine-local-agent-adapters.md#what-the-repository-declares): add each local path
they call refused, and name in `allowed` each tracked file a pattern would match. Keep a policy-endpoint claim in a
copied document only for a binding whose tracked hook, plugin, or extension in the target invokes it. A session-start
entry that only generates adapters is not such a binding.

## Order

1. Pin a generator release that supports machine-local adapters, and change the configuration, ignore entries, examples,
   and index removal in one commit, per [Machine-Local Agent Adapters](003-machine-local-agent-adapters.md).
2. Add the generation script test-first, then its hooks, each of which skips a revision without the script.
3. Add the Pi extension where the target supports Pi and has a policy endpoint. Without one, report the gap instead of
   adding a second policy. First make Git ignore every path that policy protects, per
   [Pi Policy Extension](005-pi-policy-extension.md#precondition-git-ignores-every-protected-path).
4. Add the rules, then the dispatch module and its check where wanted.

Never copy a local file, or a value from one, from either repository. Move a value that is already tracked to its home
per [Value Homes](../../../conventions/structure/value-homes.md), and tell the user that history still holds it.

## Proof

From a fresh clone with made-up local files: the validators pass; generation leaves `git status` clean; an override
changes each supported profile's adapter and nothing becomes tracked; a forced add of each guarded local path is refused
at commit, and one committed anyway fails the pull-request gate; a linked worktree reads the primary checkout's local
files; adding a worktree of a revision made before the adoption exits `0`; and the context listing prints them. Then run
the target's gates, and record which harness hooks no live session has proven.
