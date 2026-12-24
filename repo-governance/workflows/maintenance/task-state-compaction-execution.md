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
- `limit` (`number`, optional, default `1000`): the line count a state file must exceed to trigger, and the ceiling each
  staged file must end at or below, unless step 6 allows otherwise.
- `trigger` (`enum`: `size`, `handoff`, `request`; optional): the trigger that holds. `size` holds only when step 2
  counts a file above `limit`. When omitted, step 2 finds it.

The session must be the writer that HANDOFF.md names. HANDOFF.md names its writer by a session label, never by host,
user, or path. When it names another writer, stop and report, unless the
[writer rule](task-state-compaction-execution/001-decisions-resume-and-writes.md#naming-and-taking-over-the-writer)
allows a takeover. When it names none, this session names itself.

The folder holds five files, whose contents and keep rules
[Layout, Keep Rules, and Plan Boundary](task-state-compaction-execution/002-layout-keep-rules-and-plan-boundary.md#the-five-files)
sets out. The folder sits under `local-tmp/`, which the repository keeps out of git. A single progress file is split
into the five files by that module, and plan progress never enters these files.

## Sequence

No agent is dispatched; the writer session runs every step.

1. **Scan and snapshot** (sequential): before any copy, scan every file the folder holds, including each file in
   `archive/`, and the progress file when one exists. Write their NUL-delimited paths to a temporary list file outside
   the folder, then run `scripts/public-safety/outbound-preflight.sh --surface baseline --file-list <list>` from the
   repository root, the pinned TruffleHog and shape scanner. Exit 0 continues; exit 1 ends the run under Secret found;
   any other exit, including 2, ends it under Scan unavailable. Nothing is copied unless the scan exits 0. Otherwise
   record each file's SHA-256 for step 7.
2. **Measure** (sequential): count the lines of each state file, and of the progress file when one exists. A `size`
   trigger holds only when a count exceeds `limit`. With no trigger holding, no handoff, and no request, stop with the
   outcome `not-due`.
3. **Archive** (sequential): copy each original to `archive/<stamp>--<name>`, where `<stamp>` is the UTC time as
   `YYYYMMDDTHHMMZ`, read when this step starts. Compare each copy byte for byte with its source. A name already present
   also takes a generated UUID after the stamp, per [Temporary Files](../../conventions/structure/temporary-files.md).
   Never overwrite an archive file.
4. **Ledger** (sequential): from the archive copies, write `archive/<stamp>--ledger.tsv` with one row per record: ID,
   kind, status, and any superseding ID, SHA, or PR.
5. **Rewrite** (sequential): write the five files into `staging-<stamp>/` from the archive copies, keeping each record
   as the module's Keep Rules require.
6. **Verify** (sequential): every check in
   [Verification Checks](task-state-compaction-execution/002-layout-keep-rules-and-plan-boundary.md#verification-checks)
   must pass before any swap.
7. **Swap** (sequential): recheck the step 1 hashes. A changed hash means another session wrote: discard the staging
   directory and return to step 1 once. Otherwise rename each staged file over its original, or into place when it has
   none, remove a progress file the split replaced once its archive copy is verified, and remove the staging directory.
8. **Log** (sequential): append a `C-` entry to PROGRESS.md with the stamp, the trigger, the archive names, line counts
   before and after, the ledger counts, the verification result, and any file above the limit. If the append fails,
   retry once.
9. **Hand over** (conditional, handoff only): name the successor as writer in HANDOFF.md and confirm its resume order.

## Exit

Status (`enum`) is the bracketed name.

- **Success** [`compacted`]: every check passes, the files are swapped, the `C-` entry is written, and the archive holds
  every original. Outputs: the five state files, the archive copies, and the ledger, all under `local-tmp/<slug>/`.
- **Not due** [`not-due`]: step 2 found no trigger holding. Nothing changed.
- **Stale** [`stale`]: a step 7 hash differed, and nothing was replaced. One retry from step 1; a second stale result
  stops the run.
- **Verification failed** [`failed`]: nothing was swapped, so the originals stand. The staging directory stays for
  review, and the failed check is reported.
- **Swap failed midway** [`failed-swap`]: restore each replaced file from its archive copy, remove each state file the
  swap newly created, and stop. The progress file stays.
- **Log pending** [`log-pending`]: the swap and the archive stand. The next session appends the `C-` entry from the
  ledger before any other write.
- **Secret found** [`secret-found`]: stop at once, from step 1 or step 6, and write no further copy. Move, never delete,
  each copy that holds the hit, staged, newly archived, or older, into `quarantine/<stamp>/`. Report each path and line
  number, never the value. Originals stay in place; the owner decides on rotation and removal.
- **Scan unavailable** [`scan-unavailable`]: the scanner did not run, or returned another exit. Nothing is copied or
  moved, and the run never falls back to judging the files by reading them.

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
