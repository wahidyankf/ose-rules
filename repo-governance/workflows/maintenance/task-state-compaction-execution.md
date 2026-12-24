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
It starts when one trigger holds: a state file exceeds 1,000 lines, a handoff is about to start, or the owner asks for
compaction. An adopter may set other limits.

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
repository keeps out of git.

## Sequence

No agent is dispatched. The writer session runs every step, since only it holds the context.

1. **Snapshot** (sequential): record the SHA-256 of each of the five files. Step 7 compares against these values.
2. **Measure** (sequential): count the lines of each of the five files. When no trigger holds and no handoff or request
   applies, stop with the outcome `not due`.
3. **Archive** (sequential): copy each file to `archive/<stamp>--<name>`, where `<stamp>` is the UTC time in
   `YYYYMMDDTHHMMZ` form, read when this step starts. Compare each copy byte for byte with its source. Add a counter
   suffix when a name exists, as [Temporary Files](../../conventions/structure/temporary-files.md) requires of names
   that never collide. Never overwrite or delete an archive file.
4. **Ledger** (sequential): from the archive copies, write `archive/<stamp>--ledger.tsv` with one row per record: ID,
   kind, status, and the superseding ID, SHA, or PR where one applies.
5. **Rewrite** (sequential): write the five files from the archive copies into `staging-<stamp>/`. Keep every record of
   these kinds: `G`, `O-`, `L-`, `P-`, `B-`, `X-`, `F-`, `K-`, and each `T-` that is not done with a SHA or PR. Quote
   owner text verbatim with its source and date. Mark a superseded `O-` record `superseded by O-<id>`, and quote the
   statement that replaced it. Collapse a done `T-` record that cites a SHA or PR to one line: its ID, its outcome, and
   that SHA or PR.
6. **Verify** (sequential; every check must pass before any swap):
   - Each ledger ID of a kept kind appears in the staged files with the same status, or as a collapsed done line with
     the same SHA or PR.
   - The count of open, blocked, authorising, and superseded records per kind matches the ledger.
   - The goal in GOAL.md matches the archived goal byte for byte.
   - No secret-shaped text appears, such as keys, tokens, passwords, connection strings, or environment values. The
     repository's secret scanner runs where one is configured.
   - Each staged file ends below 1,000 lines. The verbatim goal and owner text are never cut to meet this; a file that
     cannot fall below the limit is reported instead.
7. **Swap** (sequential): recheck the step 1 hashes. A changed hash means another session wrote; discard the staging
   directory and return to step 1 once. Otherwise rename each staged file over its original, then remove the staging
   directory.
8. **Log** (sequential): append a `C-` entry to PROGRESS.md with the stamp, the trigger, the archive names, line counts
   before and after, the ledger counts, and the verification result.
9. **Hand over** (conditional, handoff only): name the successor as the writer in HANDOFF.md and confirm its resume
   order.

## Exit

- **Success**: every check passes, the files are swapped, the `C-` entry is written, and the archive holds every
  original. The outputs are the five state files at `local-tmp/<slug>/`, each archive copy at `archive/<stamp>--<name>`,
  and the ledger at `archive/<stamp>--ledger.tsv`.
- **Not due**: step 2 found no trigger. Nothing changed.
- **Stale**: a step 7 hash differed. Nothing was replaced. One retry from step 1; a second stale result stops the
  workflow.
- **Verification failed**: nothing was swapped, so the originals stand. The staging directory stays for review, and the
  failed check is reported.
- **Swap failed midway**: restore each replaced file from its archive copy before stopping.
- **Secret found**: stop at once and write no further copy. Report the file and the archive name, never the value. The
  owner decides on rotation and removal.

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
