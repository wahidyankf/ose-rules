# ose-rules

A portable catalog of governance, planning, agent, and skill artifacts adopted one at a time by explicit request. See
[README.md](README.md) for the adoption model.

Follow [Working Language](repo-governance/conventions/writing/working-language.md) for authored text and English
replies, and [Content Quality](repo-governance/conventions/writing/content-quality.md) for documents, including plans.

## What This Repository Is For

Everything here is copied elsewhere, so an artifact meaningful only in its original home is not publishable.

## Related Repositories

This repository is one of the seven `ose-projects` repositories, a navigation label only: not an organization, parent,
parity group, or shared release; members version, gate, and release independently. Upstream consumption: pinned
[hippo](https://github.com/wahidyankf/hippo) and [rhino](https://github.com/wahidyankf/rhino) releases, and FERRET from
[ose-public](https://github.com/wahidyankf/ose-public). Knowledge sharing: those three, the private sibling
[ose-private](https://github.com/wahidyankf/ose-private) (Private),
[py-typekit](https://github.com/wahidyankf/py-typekit), and [ex-bdd](https://github.com/wahidyankf/ex-bdd) adopt from
this catalog by explicit copy; none is a parity sibling. The [catalogue](README.md#related-repositories) describes each;
catalog artifacts name none.

## Publishing Rules

- **Write portably.** No artifact names a specific repository, person, machine, host, directory, or organization. State
  the rule and let the adopter record where it applies.
- **Publish ready work only.** An adopter must never discover that a rule was a draft; experiments stay in the
  repository running them.
- **Publish through `main` only.** Do not create a repository version tag or GitHub Release. An adopter resolves the
  published `main` head to a full commit SHA, and published history is never rewritten.

## Local Context

When a task needs a path outside this checkout or another machine, run `./rhino context list` per
[Use Local Context](repo-governance/workflows/maintenance/use-local-context.md) instead of guessing. Local files and
agent adapters stay untracked, per [Value Homes](repo-governance/conventions/structure/value-homes.md).

## Public Safety

All file content, names, commits, branches, pull-request text, and published logs are outbound.
[`scripts/public-safety/`](scripts/public-safety/README.md) screens them;
[leak review](repo-governance/workflows/quality/pr-leak-review.md) gates each push and merge. Any finding or failed scan
blocks without allowlists or bypasses. Replace unsafe examples with semantic placeholders, or drop those that would lose
meaning.

See [Agent Environment-File Access](repo-governance/conventions/security/agent-env-file-access.md) for the portable
secret-wrapper pattern.

## Production Data

Never directly connect to, query, inspect, or change a production data store, even to read; hand a human the query to
run, per [Production Data Access](repo-governance/conventions/security/production-data-access.md). This limits only
direct agent access, not user-authorized release or deploy tooling, health probes, or local, test, and ephemeral data.

## Authoring Rules

- Every governed document declares `description` and `when_to_use` in frontmatter; skills and agents declare more, per
  [artifact-metadata.md](repo-governance/conventions/structure/artifact-metadata.md).
- `AGENTS.md`, any root instruction shim a harness requires, and each `repo-governance/**/*.md` file hold **1000 words**
  at most. An oversized document splits into an entrypoint plus ordered companion modules in a sibling directory named
  exactly after it.
- Names are lowercase kebab-case. See [file-naming.md](repo-governance/conventions/structure/file-naming.md).
- Every directory holding governed documents carries a `README.md` index. An empty governed directory fails.
- Internal links resolve to a document, never a directory. Check volatile technical claims against authoritative
  sources.
- Shell scripts are Bash, run `set -euo pipefail`, stay executable, and carry descriptive comments.
- Adopted standards and plan requirements bind in full: meet them where work touches, refactoring as needed, and never
  propose or record a departure to avoid that work, per
  [Standards Bind in Full](repo-governance/principles/standards-bind-in-full.md).
- Answer how far a plan or long task has got as
  [Progress Answers](repo-governance/development/agents/task-tracking/004-progress-answers.md) says.
- Before any rule edit, follow [Rules Propagation](repo-governance/workflows/quality/rules-propagation.md) unprompted.
- Dispatch every create, modify, update, or delete of code or declarative configuration to the fitting `swe-*` agent,
  except a harness without subagents or a tool repin, per
  [SWE Delegation](repo-governance/development/agents/swe-delegation.md).

## Layout

[README.md](README.md#layout) maps the roots. They are direct, and `./rhino harness adapters generate` writes every
adapter _from_ them.

`specs/fixtures/` is byte-identical across implementations and verified by digest, so it is excluded from formatting and
linting, which would break the digest another repository checks.

## Gates

```bash
mise install         # once: the pinned Node.js, pnpm, ShellCheck, shfmt, uv, and Python
pnpm install         # once: dependencies from the lockfile
pnpm run test:quick  # typecheck, strict lint, and unit tests over the tree
pnpm run check:complete  # the pull-request surface over your change
pnpm run lint         # the strict oxlint gate over the tree
pnpm run format       # rewrite what the format gate would reject
```

Compute-bearing scripts carry the checksum-pinned `./hippo` guard; invoke them directly, never double-wrapped. Inspect
queue, admission, and bounded history with unguarded `./hippo status`, `./hippo watch`, and `./hippo history`.

`repo-config.yml` declares gate commands and surfaces. Hooks and `check:complete` dispatch the registry through
`./rhino gate run --surface <surface>`. Hosted jobs select their entries explicitly with `--entry`; when a hosted gate
changes, keep those selections aligned with the registered pull-request surface and verify execution in the hosted job
log. Each gate chooses the files it inspects.

`./ferret` pins FERRET from `ferret.lock` the same way; [README.md](README.md#harness-capture) covers capture. Every
surface here — wrappers, hooks, shipped scripts — sits at the floor tier of the
[Command-Line Interface](repo-governance/conventions/structure/command-line-interface.md) convention; this repository
builds no command-line product.

`./rhino` is a pinned wrapper; [README.md](README.md#gate-inventory) holds how it verifies and when it refuses.

Delivery worktrees live only at `{repository location}/worktrees/<task>`; sibling `*-worktrees/` directories are
forbidden. Delivery is worktree to pull request to merge, then cleanup. Hooks hold only staged-file formatting and the
staged-path guard at commit, the commit-message lint, and the leak scan at push; the pull-request workflow runs every
other check and ends in the required `quality-gate` check.
