---
description: >-
  Fixes which spellings of `oxfmt` and `markdownlint-cli2` run without admission, and why every other spelling stays
  guarded.
when_to_use: >-
  Use when running, wiring, or reviewing a guard or hook that lets these two tools skip admission.
---

# Unadmitted Tool Runs

Runs of `oxfmt` and `markdownlint-cli2`, in any mode over any files, need no admission. Each pass is bounded and
restartable, so queueing it behind heavy runs wastes time and saves no capacity. All other compute stays guarded.

## Allowed Spellings

A boundary hook or guard allows exactly these four launcher spellings, where `<tool>` is one of the two tools:

- `npx --no-install <tool>`
- `npm exec --no -- <tool>`, with the `--` optional
- `pnpm exec <tool>`, which runs only a binary the lock file installed and never fetches one
- `pnpm <tool>`, the shorthand for an admitted tool, judged the same way as `pnpm exec <tool>`

A direct call to the installed tool, or a package script that runs only these tools, needs no wrapper either. A package
script that runs its own `./hippo run`, such as `lint`, is started as `pnpm run <script>` with no second boundary.

## Denied Spellings

- `npx --no <tool>`: when the tool is missing it exits 0 without running, so a `--check` gate passes falsely.
- `npm exec --no-install <tool>`: npm only warns and still installs the missing tool.
- `pnpm` verbs that add, fetch, install, or run package code or arbitrary commands: `install`, `i`, `install-test`,
  `it`, `add`, `dlx`, `x`, `create`, `update`, `up`, `upgrade`, `fetch`, `rebuild`, `rb`, `remove`, `rm`, `uninstall`,
  `un`, `ci`, `clean-install`, `ic`, `install-clean`, `pipeline`, `recursive`, `multi`, `m`, `deploy`, `with`, and
  `store`. The guard judges the verb after pnpm's global flags, including the value-taking ones such as `-C`,
  `--filter`, `--store-dir`, and `--lockfile-dir`.
- Any other word that is not a pnpm command, such as `pnpm fakebin` or the script shorthand `pnpm lint`. pnpm runs the
  package script of that name if one exists, and otherwise a binary from `node_modules/.bin`. The guard cannot read
  package scripts, so it denies such a word. Run a script with `pnpm run <script>` and a tool with `pnpm exec <tool>`.
- `pnpm with`, which runs another pnpm version, and `pnpm store`, whose `add` fetches packages. The guard denies the
  whole `store` verb.
- A version suffix such as `oxfmt@0.82.0`, a path, any other tool, any other flag before the tool, and a quoted tool
  name, which fails closed.
- A compound line in which any other segment is guarded compute.

## Enforcement

**Unenforced by decision** for ad hoc runs, because a pass that skips admission harms no shared capacity. The guard and
any native hook allow the two spellings and deny the rest. The guard checks the first word of each segment, so a
launcher such as `xargs` or `find -exec` can hide a guarded verb; that gap predates this rule and stays open here.

`pnpm approve-builds` records approvals for later installs and runs no script, so it is allowed.

The guard also allows `pnpm dedupe`, `import`, `link`, `patch-commit`, `env`, `runtime`, and `self-update`. npm's branch
allows `npm dedupe` and `npm link`, and it has no counterpart for the other four, so this gap stays open.
