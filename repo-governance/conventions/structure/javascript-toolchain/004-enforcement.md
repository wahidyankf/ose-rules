---
description: >-
  Ordered continuation of JavaScript Toolchain Convention, covering how each rule is enforced.
when_to_use: >-
  Use after the parent entrypoint routes to this ordered module.
---

# JavaScript Toolchain — Enforcement

[Back to JavaScript Toolchain Convention](../javascript-toolchain.md)

| Rules         | Disposition    | Enforced by                                                                                                        |
| ------------- | -------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1-3, 6, 8, 14 | gated          | a `js-toolchain` check on the pull-request surface                                                                 |
| 4             | partly covered | `js-toolchain` checks install shape, retirement order, and keys; review owns rule 4 limits and Dockerfile installs |
| 13            | partly covered | `js-toolchain` checks headings and reasons; fit and autofix are reviewed                                           |
| 5             | gated          | the pull-request audit gate                                                                                        |
| 7             | gated          | an `oxlint` check on the pull-request surface                                                                      |
| 9, 10         | gated          | `format-staged`, which runs oxfmt, and the pull-request `oxfmt --check`                                            |
| 11            | partly covered | `js-toolchain` rejects competing formatter packages; review checks the rest                                        |
| 12            | unenforced     | by decision: a reviewer judges the document's subject                                                              |
| 15            | gated          | `js-toolchain` for the pin and options, `js-typecheck` for the `tsc` run                                           |

A gated rule is enforced once its check exists. Until then, review holds it, and the declaration names the check.

## Checker Limits for Rule 4

`js-toolchain` reads `run:` text as POSIX shell, whatever `shell:` names, and reads Dockerfile `RUN` lines only for
Node.js sources; review owns Dockerfile installs. A step it cannot parse, such as a PowerShell backtick, is refused. A
shell that reads standard input is refused when no heredoc body follows it, such as `curl … | bash`; its heredoc body is
read as commands, as in `bash -s -- prod <<EOF`. Inside `((…))` a `<<` is a shift, never a heredoc. `bash -n`,
`--version`, and `--help` run nothing and pass. Not read: a script file a step runs, a command named by a variable, a
substitution's output, the environment (`PATH`, `BASH_ENV`), mise tasks, and actions other than `setup-node` and
`mise-action`. Launchers read: `hippo run`, `corepack`, `env`, `timeout`, `mise`, `sudo`, `time`, `command`, `nice`,
`nohup`, `setsid`, `ionice`, `xargs`, `exec`, `stdbuf`, `doas`, `flock`, `npx`, `pnpx`, `bunx`, `eval`, `watch`, and
`pnpm` with `exec`, `x`, or `dlx`; a shell with `-c` runs its string. A shell string the checker must read is literal: a
variable in its command position, such as `bash -c "$CMD"`, is refused. The checker guards against drift by honest
authors, not deliberate evasion; review owns each unread form.
