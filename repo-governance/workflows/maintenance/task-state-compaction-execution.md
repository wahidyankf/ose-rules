---
name: task-state-compaction-execution
description: >-
  Compacts the state folder of one long-running task under local-tmp into five current files. It archives each original
  verbatim and verifies that no open, authorising, or secret-bearing record was dropped.
when_to_use: >-
  Use when a state file passes 1,000 lines, before a handoff, when the owner asks for compaction, or when a resumed
  session finds a compacted folder.
---

# Task State Compaction

## Entry

This workflow rewrites one task's state folder, `local-tmp/<slug>/`, so a resumed session reads less and loses nothing.
It starts when one trigger holds: a state file exceeds `limit` lines, a handoff is about to start, or the owner asks for
compaction.

Inputs:

- `folder` (`directory`, required): the task's state folder, `local-tmp/<slug>/`. No default.
- `limit` (`number`, optional, default `1000`): the line count a state file must exceed to trigger, and the count each
  staged file must end at or below. An adopter may set another limit.
- `trigger` (`enum`: `size`, `handoff`, `request`; optional): the trigger that holds. When omitted, step 2 finds it.

The session must be the writer. HANDOFF.md names the writer by a session label, never by host, user, or path. When it
names another writer, stop and report; do not compact. When it names none, this session names itself.

The folder holds five files:

| File           | Holds                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| `GOAL.md`      | the goal verbatim (`G`); owner instructions and rule decisions (`O-`); limits and exceptions (`L-`)   |
| `TODO.md`      | items (`T-`) with status, dependency, and evidence                                                    |
| `DECISIONS.md` | pending decisions (`P-`) with their options and the items they block                                  |
| `PROGRESS.md`  | dated notes, collapsed done items, and compaction entries (`C-`)                                      |
| `HANDOFF.md`   | writer, resume order, checkouts (`X-`), blockers (`B-`), file ledger (`F-`), facts (`K-`), next steps |

An ID is a prefix and a number. Once assigned, it is never reused. The folder sits under `local-tmp/`, which the
repository keeps out of git. A folder holding one progress file instead of the five is split as
[Layout, Keep Rules, and Plan Boundary](task-state-compaction-execution/002-layout-keep-rules-and-plan-boundary.md) sets
out, and plan progress never enters these files.

## Sequence

No agent is dispatched; the writer session runs every step.

1. **Scan and snapshot** (sequential): before any copy, scan each file the folder holds, the five or the one progress
   file, for secret-shaped text such as keys, tokens, passwords, connection strings, or environment values, using the
   repository's secret scanner where one is configured. A hit ends the run under Secret found, with nothing copied.
   Otherwise record each file's SHA-256 for step 7.
2. **Measure** (sequential): count the lines of each state file. With no trigger, no handoff, and no request, stop with
   the outcome `not-due`.
3. **Archive** (sequential): copy each file to `archive/<stamp>--<name>`, where `<stamp>` is the UTC time as
   `YYYYMMDDTHHMMZ`, read when this step starts. Compare each copy byte for byte with its source. A name already present
   also takes a generated UUID after the stamp, per [Temporary Files](../../conventions/structure/temporary-files.md).
   Never overwrite an archive file.
4. **Ledger** (sequential): from the archive copies, write `archive/<stamp>--ledger.tsv` with one row per record: ID,
   kind, status, and any superseding ID, SHA, or PR.
5. **Rewrite** (sequential): write the five files into `staging-<stamp>/` from the archive copies, keeping each record
   as the Keep Rules of the module requires.
6. **Verify** (sequential; every check must pass before any swap):
   - Each kept ledger row, each `C-` entry, and each dated note appears in the staged files with its status, or as a
     collapsed line with its SHA or PR.
   - The open, blocked, authorising, and superseded counts per kind match the ledger.
   - The goal in GOAL.md matches the archived goal byte for byte.
   - No secret-shaped text appears in any staged file, under the rule of step 1.
   - Each staged file ends at or below `limit` lines. Protected text, the goal and the `O-` and `L-` records, is never
     cut to meet this. A file of only protected text that stays above the limit does not fail; the Log entry names it.
7. **Swap** (sequential): recheck the step 1 hashes. A changed hash means another session wrote: discard the staging
   directory and return to step 1 once. Otherwise rename each staged file over its original, remove a progress file the
   split replaced once its archive copy is verified, and remove the staging directory.
8. **Log** (sequential): append a `C-` entry to PROGRESS.md with the stamp, the trigger, the archive names, line counts
   before and after, the ledger counts, the verification result, and any file above the limit.
9. **Hand over** (conditional, handoff only): name the successor as writer in HANDOFF.md and confirm its resume order.

## Exit

Status (`enum`) is the bracketed name.

- **Success** [`compacted`]: every check passes, the files are swapped, the `C-` entry is written, and the archive holds
  every original. Outputs:
  - state files (`file-list`): `local-tmp/<slug>/{GOAL,TODO,DECISIONS,PROGRESS,HANDOFF}.md`;
  - archive copies (`file-list`): `local-tmp/<slug>/archive/<stamp>--<name>`;
  - ledger (`file`): `local-tmp/<slug>/archive/<stamp>--ledger.tsv`.
- **Not due** [`not-due`]: step 2 found no trigger. Nothing changed.
- **Stale** [`stale`]: a step 7 hash differed, and nothing was replaced. One retry from step 1; a second stale result
  stops the run.
- **Verification failed** [`failed`]: nothing was swapped, so the originals stand. The staging directory stays for
  review, and the failed check is reported.
- **Swap failed midway** [`failed`]: restore each replaced file from its archive copy before stopping.
- **Secret found** [`secret-found`]: stop at once and write no further copy. Delete any staged or archived copy of the
  file with the hit, then report its path and line number, never the value. The owner decides on rotation and removal.

## Example Usage

```text
Run task-state-compaction-execution on local-tmp/<task-slug>/, because TODO.md passed 1,000 lines.
```

## Related Workflows

- [Dev Artifact Clean-Up](dev-artifact-clean-up.md) removes the folder when the task ends.
- [Plan Handover and Takeover](../plan/plan-handover-and-takeover.md) hands over a plan; this workflow compacts the
  scratch state of any task.

## Modules

1. [Decisions, Resume, and Writes](task-state-compaction-execution/001-decisions-resume-and-writes.md)
2. [Layout, Keep Rules, and Plan Boundary](task-state-compaction-execution/002-layout-keep-rules-and-plan-boundary.md)
