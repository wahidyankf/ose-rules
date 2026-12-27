# OSE Rules

A reference catalog of governance, planning, agent, and skill artifacts that other repositories may adopt — one named
artifact at a time, by explicit request, and never automatically.

## What This Is

`ose-rules` publishes the canonical, reusable form of a plan system and a governance system that grew across several
repositories and drifted apart in the process. Its purpose is to make that shared form findable, teachable, and safe to
copy.

It publishes **ready** artifacts. Something experimental does not belong here; a repository that adopts from this
catalog should not be discovering that a rule was a draft.

## What This Is Not

This is a catalog, not an authority, and adoption is a copy rather than a subscription.

- Adoption is explicit, scoped, and one-off. Nothing here reaches into an adopting repository.
- There is no synchronization service, no pin check, no byte-identity check, and no drift ledger.
- After adoption, the adopting repository owns its copy. It may adapt, extend, or diverge, and neither repository is
  obliged to notice.
- An agent that notices a useful artifact here may report the option and its trade-off. It may not adopt unasked.

The trade-off is deliberate: guaranteed consistency would require an obligation nobody agreed to. A repository stays the
author of its own rules.

## Layout

Roots are direct. An agent looking for a governed artifact opens one of three places and finds it, without a package
boundary, a build step, or a generated intermediate in between.

| Root                                            | Holds                                                                               |
| ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`repo-governance/`](repo-governance/README.md) | principles, conventions, development standards, and workflows                       |
| [`agents/`](agents/README.md)                   | canonical agent definitions                                                         |
| [`.agents/skills/`](.agents/skills/README.md)   | canonical skills, one directory per skill, each with a `SKILL.md`                   |
| [`docs/`](docs/README.md)                       | reference records the gates and policies cite, such as the security waiver register |

Beside them, [`specs/`](specs/README.md) holds the shared fixture corpora, and `scripts/` holds the repository's own
gates. Some of those scripts, with the example files at the root, are also tested templates that the
[Adopting Local Customization](repo-governance/development/agents/harness-adapters/006-adopting-local-customization.md)
module copies into another repository.

Every file under those roots is authored and read directly. None of them is generated from another source, and none of
them is nested inside a package, workspace, or app directory. A harness-specific adapter, where a harness needs one, is
generated _from_ these roots and never becomes the thing an editor edits.

`./rhino harness adapters generate` writes every adapter, reading the canon and the six declared profiles in
`repo-config.yml`; the generated output is never edited directly. Command Code reads root `AGENTS.md` and
`.agents/skills/` natively, without a shim or skill copies. Native runtime discovery and enforcement are not verified by
any gate.

### Machine-Local Adapters and Files

[Value Homes](repo-governance/conventions/structure/value-homes.md) says which values are committed, machine-local, or
read from the environment.

Skill adapters and `CLAUDE.md` are committed. Agent adapters are not: each machine generates them, Git ignores them, and
each person may bind their own models. Run once after cloning:

```bash
./rhino harness adapters generate
```

After that, [`scripts/generate-local-adapters.mjs`](scripts/generate-local-adapters.mjs) regenerates them on its own:
after a merge, after a branch change, during `pnpm install`, and at session start in Claude Code, Codex, Command Code,
Muse, OpenCode, and Pi. It never fails its caller. It does nothing in CI, waits at most 60 seconds plus 15 seconds to
stop, and otherwise prints one warning with the command to run by hand.

- A new linked worktree has no hook files of its own until its first `pnpm install`, which also generates. Do not count
  on `git worktree add` itself to generate.
- Codex, Command Code, and Pi run project hooks only in a project the user trusts, and Codex also asks the user to trust
  each hook definition. No gate proves that an installed harness runs its session hook, and the Muse `SessionStart`
  entry has not been checked against Muse documentation.
- A harness may read its agent list before the hook ends, so a new adapter can first appear in the next session.
- `git pull --rebase` runs `post-merge` only when it fast-forwards. With diverged commits it runs `post-checkout` before
  it replays them, so run the script afterwards when a replayed commit changes an agent.

To make a checkout your own:

- **Override a model.** Copy [`repo-config.local.example.yml`](repo-config.local.example.yml) to
  `repo-config.local.yml`, edit the copy, and generate again.
- **Describe this machine.** Copy [`agent-context.local.example.yml`](agent-context.local.example.yml) to
  `agent-context.local.yml`, edit the copy, and check it with `./rhino context list`.
- **Keep both private.** Git ignores them, and the staged-path guard refuses one in the Git index, in the `pre-commit`
  hook and in the pull-request gate. Keep them writable by their owner only. A linked worktree without its own copy
  reads the primary checkout's.
- **After a pull.** The first pull past the commit that untracked the adapters deletes them from that clone; generate
  again.

`./rhino harness adapters validate` compares the committed adapters, checks both examples, and reports a tracked adapter
and a tracked override or context file. It does not report a missing or stale machine-local adapter.

## Harness Capture

FERRET records coding-agent harness activity. Capture is registered at the user level of the maintainer's harness
configuration, not in this repository, so nothing here forwards hook payloads. Use `./ferret` to query the local record
— `./ferret status --json`, whose `dataHome` names where it lives, and `./ferret usage --group-by tool --json`.

## Gate Inventory

`repo-config.yml` declares every gate once, and `./rhino gate run --surface <surface>` dispatches it. The hooks hold
only the work that must run on the author's machine: `pre-commit` rewrites staged files and then refuses a forbidden
path in the Git index, `commit-msg` lints the message, and `pre-push` scans the pushed range for leaks. The pull-request
workflow replays those and runs every other check as four parallel jobs that the required `quality-gate` job aggregates.
`pnpm run check:complete` runs the whole `pull-request` surface locally over your change. Run `mise install` once to get
the pinned Node.js, pnpm, ShellCheck, shfmt, uv, and Python, `pnpm install` to restore the lockfile,
`pnpm run test:quick` for the typecheck, lint, and unit-test gates, and `pnpm run lint` for the strict oxlint gate
alone.

`./rhino` is a wrapper, not the tool: it installs the release `rhino.lock` pins, verifies the published archive digest
before extracting and the executable's reported identity before running, and refuses rather than fall back to any
`rhino` on `PATH`. Exit `125` is the wrapper refusing; every other code is RHINO's. A correction to the pin ships as a
new version, never an edit to what a published tag resolved to.

| Check                     | Surface                      | Scope             | Command                                                                                                                                                       | Test location                                                                     |
| ------------------------- | ---------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `format-staged`           | `pre-commit`, `pull-request` | changed files     | `scripts/format-staged.mjs` (rewrites locally, verifies clean in CI)                                                                                          | none here; CI replays it as a clean-tree check                                    |
| `staged-environment`      | `pre-commit`, `pull-request` | git index         | `scripts/check-tracked-paths.mjs`                                                                                                                             | `scripts/check-tracked-paths.test.mjs`                                            |
| `commit-message`          | `commit-msg`, `pull-request` | commit            | `scripts/check-commit-message.sh`                                                                                                                             | none here                                                                         |
| `commit-history`          | `pull-request`               | commit range      | `scripts/check-commit-range.sh <base> <head>`                                                                                                                 | none here                                                                         |
| `public-safety-range`     | `pre-push`, `pull-request`   | commit range      | `scripts/run-node.sh scripts/check-public-safety.mjs`                                                                                                         | the node:test suites (through `public-safety-tests`)                              |
| `public-safety-message`   | `pull-request`               | commit range      | `scripts/run-node.sh scripts/check-public-safety.mjs`                                                                                                         | the node:test suites (through `public-safety-tests`)                              |
| `public-safety-tree`      | `pull-request`               | global            | `scripts/run-node.sh scripts/check-public-safety.mjs`                                                                                                         | the node:test suites (through `public-safety-tests`)                              |
| `public-safety-tests`     | `pull-request`               | global            | `scripts/run-node.sh --test <suites>`                                                                                                                         | the node:test suites (are the test)                                               |
| `markdown-format`         | `pull-request`               | global            | `pnpm exec oxfmt --check .`                                                                                                                                   | none here; oxfmt is tested upstream                                               |
| `markdown-lint`           | `pull-request`               | global            | `pnpm exec markdownlint-cli2`                                                                                                                                 | none here; markdownlint is tested upstream                                        |
| `js-toolchain`            | `pull-request`               | global            | `node scripts/check-js-toolchain.mjs`                                                                                                                         | `scripts/check-js-toolchain.test.mjs`                                             |
| `js-toolchain-tests`      | `pull-request`               | global            | `node --test scripts/check-js-toolchain.test.mjs`                                                                                                             | `scripts/check-js-toolchain.test.mjs` (is the test)                               |
| `js-coverage`             | `pull-request`               | global            | `pnpm run test:coverage`                                                                                                                                      | c8 over every node:test file, 99 floor (`.c8rc.json`)                             |
| `js-lint`                 | `pull-request`               | global            | `pnpm exec oxlint -c .oxlintrc.json --deny-warnings --type-aware .`                                                                                           | none here; the configuration is the check                                         |
| `js-typecheck`            | `pull-request`               | global            | `pnpm exec tsc -p tsconfig.json`                                                                                                                              | none here; the configuration is the check                                         |
| `js-audit`                | `pull-request`               | lockfile packages | `pnpm audit --audit-level=low`                                                                                                                                | owner: repository maintainer; failure blocks merge, see Live Registry Checks      |
| `python-lint`             | `pull-request`               | global            | `uv run --locked --project scripts/security-scanners ruff check --config scripts/security-scanners/pyproject.toml .`                                          | none here; the configuration is the check                                         |
| `python-format`           | `pull-request`               | global            | `uv run --locked --project scripts/security-scanners ruff format --check --config scripts/security-scanners/pyproject.toml .`                                 | none here; the configuration is the check                                         |
| `python-tests`            | `pull-request`               | global            | `uv run --locked --project scripts/security-scanners python -I -B scripts/test-ci-node-npm.py`                                                                | `scripts/test-ci-node-npm.py` (is the test)                                       |
| `python-coverage`         | `pull-request`               | global            | branch coverage of the retirement script, fail under 99                                                                                                       | `scripts/test-ci-node-npm.py` (is the test)                                       |
| `semgrep-rules-test`      | `pull-request`               | global            | `uv run --locked --project scripts/security-scanners semgrep --test --config scripts/security-scanners/semgrep/rules scripts/security-scanners/semgrep/tests` | `scripts/security-scanners/semgrep/tests/` (is the test)                          |
| `semgrep`                 | `pull-request`               | global            | `uv run --locked --project scripts/security-scanners semgrep scan --config scripts/security-scanners/semgrep/rules --error .`                                 | rules tested by `semgrep-rules-test`                                              |
| `pip-audit`               | `pull-request`               | global            | `uv export --locked (hashes), then uv run pip-audit --require-hashes --strict`                                                                                | none here; live vulnerability check                                               |
| `artifact-metadata`       | `pull-request`               | global            | `./rhino metadata validate`                                                                                                                                   | none here; RHINO validator                                                        |
| `word-budget`             | `pull-request`               | global            | `./rhino governance word-budget validate`                                                                                                                     | none here; RHINO validator                                                        |
| `quality-gates`           | `pull-request`               | global            | `./rhino governance quality-gates validate`                                                                                                                   | none here; RHINO validator                                                        |
| `internal-links`          | `pull-request`               | global            | `./rhino md internal-link validate`                                                                                                                           | none here; RHINO validator                                                        |
| `mermaid`                 | `pull-request`               | global            | `./rhino md mermaid validate`                                                                                                                                 | none here; RHINO validator                                                        |
| `frontmatter`             | `pull-request`               | global            | `./rhino md frontmatter validate`                                                                                                                             | none here; RHINO validator                                                        |
| `heading-hierarchy`       | `pull-request`               | global            | `./rhino md heading-hierarchy validate`                                                                                                                       | none here; RHINO validator                                                        |
| `naming`                  | `pull-request`               | global            | `./rhino md naming validate`                                                                                                                                  | none here; RHINO validator                                                        |
| `readme-index`            | `pull-request`               | global            | `./rhino md readme-index validate`                                                                                                                            | none here; RHINO validator                                                        |
| `gate-wiring`             | `pull-request`               | global            | `./rhino gate wiring validate`                                                                                                                                | none here; RHINO validator                                                        |
| `mermaid-direction`       | `pull-request`               | global            | `node scripts/check-mermaid-direction.mjs`                                                                                                                    | `scripts/check-mermaid-direction.test.mjs`                                        |
| `mermaid-direction-tests` | `pull-request`               | global            | `node --test scripts/check-mermaid-direction.test.mjs`                                                                                                        | `scripts/check-mermaid-direction.test.mjs` (is the test)                          |
| `remote-dispatch-refusal` | `pull-request`               | global            | `scripts/check-remote-dispatch-refusal.mjs` and its test                                                                                                      | `scripts/check-remote-dispatch-refusal.test.mjs`                                  |
| `harness-adapters`        | `pull-request`               | global            | `./rhino harness adapters validate` and the hook tests                                                                                                        | the hook and adapter tests named in its command                                   |
| `hippo-consumer`          | `pull-request`               | global            | `scripts/check-hippo-consumer.mjs` and its test                                                                                                               | `scripts/check-hippo-consumer.test.mjs`                                           |
| `shell-lint`              | `pull-request`               | global            | `scripts/check-shell-lint.mjs` (ShellCheck and shfmt, pinned; see Security Controls)                                                                          | none here; it lints every tracked shell file in its declared dialect (sh or bash) |

Every check is global or runs over a commit range, because a deletion anywhere can break an unaffected document: link,
index, registry, and harness-parity checks read the whole tree. The repository's runtime code is its gate tooling: thin
Bash wrappers, JavaScript and TypeScript scripts, and one Python script with its test. Those scripts carry the tests
named in the Test location column, and `test:unit` runs the Node.js ones. The repository has no product runtime and no
behaviour corpus, and no network denial applies. `js-coverage` and `python-coverage` fail below 99% coverage of the code
under `scripts/`; the harness plugins outside it are not measured. Markdown line length (`MD013`) stays disabled by the
catalog's own decision; oxfmt wraps prose at 120 columns instead.

### Security Controls

Each control is adopted, adapted, or not applicable here. A check named in the gate column runs in the pull-request
workflow.

| Control                         | Status         | Gate or reason                                                                                                                                                       |
| ------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static code scan                | adopted        | `semgrep`, with its rules tested by `semgrep-rules-test`                                                                                                             |
| Secret and credential screening | adopted        | `public-safety-*` runs TruffleHog, pinned by SHA-256, and screens private-metadata shapes; `staged-environment` refuses secret and machine-local files in the index  |
| JavaScript dependency audit     | adopted        | `js-audit`, see Live Registry Checks                                                                                                                                 |
| Python dependency audit         | adopted        | `pip-audit`, see Live Registry Checks                                                                                                                                |
| Install integrity               | adopted        | frozen lockfile in CI, `pnpm install --ignore-scripts`, and `minimumReleaseAge`, `blockExoticSubdeps`, `trustPolicy`, and `strictDepBuilds` in `pnpm-workspace.yaml` |
| Action and tool pinning         | adopted        | workflow actions pinned to full commit SHAs; ShellCheck and shfmt downloads checksum-verified                                                                        |
| Shell lint and format           | adopted        | `shell-lint`: ShellCheck at style severity with every optional check, and `shfmt -d`, each file in its declared dialect (sh or bash)                                 |
| Python lint and format          | adopted        | `python-lint` and `python-format`, Ruff with every rule selected except the four named in its configuration                                                          |
| Advisory waivers                | adapted        | each pinned version with an advisory is recorded in `docs/reference/security-waivers.md`, under the waiver path of the Dependency Bump Policy                        |
| Container image scan            | not applicable | no container image is built or tracked                                                                                                                               |
| Infrastructure-as-code scan     | not applicable | no Terraform or Ansible configuration is tracked                                                                                                                     |
| Dynamic application scan        | not applicable | the repository serves no application                                                                                                                                 |

Load testing: not applicable yet, planned with k6.

### Live Registry Checks

Two gates query live vulnerability data, so they can fail without a change to the code. The owner of both is the
repository maintainer.

- **`js-audit`** (`pnpm audit --audit-level=low`). Scope: the packages in `pnpm-lock.yaml`, checked against the package
  registry's advisory data on each pull-request run. The bundled npm and npx launchers sit outside this scope, and
  JavaScript toolchain rule 4 retires them. Failure handling: the `repository-checks` job fails and `quality-gate`
  blocks the merge. The maintainer upgrades to a patched release under the
  [Dependency Bump Policy](repo-governance/development/workflow/dependency-bump-policy.md), or records a waiver in
  [Security Waivers](docs/reference/security-waivers.md). The gate is never edited or skipped to pass.
- **`pip-audit`** (`uv export --locked`, then `pip-audit --require-hashes --strict`). Scope: the whole locked graph of
  `scripts/security-scanners`, transitive packages included, checked against pip-audit's default vulnerability service,
  PyPI. Failure handling: the same as `js-audit`. The pins live in `scripts/security-scanners/pyproject.toml`, so an
  upgrade or waiver changes that file and the register together.

## Adoption

Two capabilities describe the whole interaction:

- **`assess-alignment`** compares a requested scope against this catalog by intent and writes nothing. Each artifact
  comes back as adopted-equivalent, locally-adapted-equivalent, a local extension, or not applicable, and anything
  contradictory comes back as a conflict or a gap.
- **`adopt-artifact`** copies named artifacts into a target repository on explicit request. It changes only the
  requested scope plus whatever local integration those artifacts need, and it records where each one came from:
  repeatable `OSE-Rules-Source` trailers and one full-SHA `OSE-Rules-Commit`.

If an adoption request names no commit, the source resolves the canonical remote's published `main` head to a full
commit SHA before anything is read or edited. A named commit must be a full SHA reachable from published `main`.

## Publishing

The catalog publishes adoption-ready artifacts directly through `main`. It has no repository versions, version tags, or
GitHub Releases. A correction is another commit on `main`; prior commits remain the exact provenance of earlier copies.

## Related Repositories

`ose-rules` is one of the eight `ose-projects` repositories. The label is navigation only: it is not an organization, a
parent repository, a parity group, or a shared release, and each member versions, gates, and releases independently. The
[Related Repositories](repo-governance/conventions/structure/related-repositories.md) convention holds the rules. This
catalogue is specific to this repository and is never copied with a catalog artifact, which names no repository.

- [`hippo`](https://github.com/wahidyankf/hippo) — public, MIT. Owns resource coordination: its source, specifications,
  and releases. Upstream consumption through `./hippo`; it also adopts artifacts from here (knowledge sharing). Start
  there to change HIPPO itself rather than its use here.
- [`ose-public`](https://github.com/wahidyankf/ose-public) — public, MIT. Owns the OSE product platform and publishes
  FERRET releases. Upstream consumption of FERRET through `./ferret`; it also adopts artifacts from here (knowledge
  sharing). Start there to work on OSE or FERRET.
- [`ose-private`](https://github.com/wahidyankf/ose-private) — private, proprietary; the private sibling. Its name and
  link are public by the maintainer's 2026-10-07 decision; its contents are not. Owns authorized OSE operations and
  infrastructure. Knowledge sharing: it adopts artifacts from here by explicit copy. Start there only as an authorized
  maintainer, through its private onboarding.
- [`rhino`](https://github.com/wahidyankf/rhino) — public, MIT. Owns repository-hygiene validation: its source,
  specifications, and releases. Upstream consumption through `./rhino`; it also adopts artifacts from here (knowledge
  sharing). Start there to change RHINO itself rather than its use here.
- [`ose-rules`](https://github.com/wahidyankf/ose-rules) — public, MIT. This repository: the portable catalog. Start
  here to adopt or change a catalog artifact.
- [`py-typekit`](https://github.com/wahidyankf/py-typekit) — public, MIT. Owns a library of typed functional primitives
  for Python. Knowledge sharing: it adopts artifacts from here by explicit copy. Start there to change py-typekit.
- [`ex-bdd`](https://github.com/wahidyankf/ex-bdd) — public, MIT. Owns behaviour-driven development testing for Elixir.
  Knowledge sharing: it adopts artifacts from here by explicit copy. Start there to change ex-bdd.
- [`super-agent`](https://github.com/wahidyankf/super-agent) — public, MIT. Owns source connectors, a command-line tool,
  and an MCP server that connect harnesses and people to data sources. Start there to change super-agent.

No member is a parity sibling, and adoption never syncs: an adopter owns its copy, as [Adoption](#adoption) describes.

## Contributing

External contributions are currently closed while the engineering patterns stabilize. Forks remain welcome under the MIT
license.

## License

MIT. See [LICENSE](LICENSE).
