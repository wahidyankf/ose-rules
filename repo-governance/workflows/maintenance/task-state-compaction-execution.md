---
name: task-state-compaction-execution
description: >-
  Compacts the state folder of one long-running task under local-tmp into five current files. It archives each original
  verbatim and verifies that no open, authorising, or secret-bearing record was dropped.
when_to_use: >-
  Use when the due check reports a folder, a state file passes 1,000 lines, a handoff nears, the owner asks for
  compaction, or a resumed session finds a compacted folder.
---

# Task State Compaction

## Entry

This workflow rewrites one task's state folder, `local-tmp/<slug>/`, so a resumed session reads less and loses nothing.
It starts, unasked, when one trigger holds: a state file exceeds `limit` lines, the state has
[grown enough](task-state-compaction-execution/003-automatic-trigger.md), a handoff is about to start, or the owner
asks.

Inputs:

- `folder` (`directory`, required): the task's state folder, `local-tmp/<slug>/`. No default.
- `limit` (`number`, optional, default `1000`): the line count a state file must exceed to trigger, and the ceiling for
  each staged file, unless step 6 allows otherwise. An adopter may set another limit.
- `growth` (`number`, optional, default `200`): the new state lines that make a folder due.
- `trigger` (`enum`: `size`, `growth`, `handoff`, `request`; optional): the trigger that holds. When omitted, step 2
  finds it.
- `scanner` (`command`, optional, default
  `scripts/public-safety/outbound-preflight.sh --surface baseline --file-list <list>`): the secret scanner and its exit
  mapping. An adopter with another scanner names it here, keeping the same mapping.

The session must be the writer that HANDOFF.md names. HANDOFF.md names its writer by a session label, never by host,
user, or path. When it names another writer, stop and report, unless the
[writer rule](task-state-compaction-execution/001-decisions-resume-and-writes.md#naming-and-taking-over-the-writer)
allows a takeover. When it names none, this session names itself as that rule sets out.

The run reads `<stamp>` once, the UTC time as `YYYYMMDDTHHMMZ`, when it starts, and every name below uses it. A name
already present also takes a generated UUID after the stamp, per
[Temporary Files](../../conventions/structure/temporary-files.md).

The folder holds five files, whose contents and keep rules
[Layout, Keep Rules, and Plan Boundary](task-state-compaction-execution/002-layout-keep-rules-and-plan-boundary.md#the-five-files)
sets out. A single progress file is split into the five files by that module, and plan progress never enters these
files.

## Sequence

No agent is dispatched; the writer session runs every step.

1. **Scan and snapshot** (sequential): before any copy, run the `scanner` over the scan set that
   [Scan Rules](task-state-compaction-execution/002-layout-keep-rules-and-plan-boundary.md#scan-rules) defines, from the
   repository root, with its NUL-delimited list in a temporary file outside the folder that the run removes on every
   exit. Apply that module's exit rules. The writer also reads each scanned file, and secret-shaped text it recognises
   is a credential hit. Nothing is copied unless every check passes. Otherwise record each file's SHA-256 for step 7.
2. **Measure** (sequential): count the lines of each state file, and of the progress file when one exists. `size` and
   `growth` hold only by these counts. With no trigger holding, no handoff, and no request, stop with the outcome
   `not-due`.
3. **Archive** (sequential): copy each original to `archive/<stamp>--<name>`. Compare each copy byte for byte with its
   source. Never overwrite an archive file.
4. **Ledger** (sequential): from the archive copies, write `archive/<stamp>--ledger.tsv` with one row per record: ID,
   kind, status, and any superseding ID, SHA, or PR.
5. **Rewrite** (sequential): write the five files into `staging-<stamp>/` from the archive copies, keeping each record
   as the module's Keep Rules require, and applying any takeover or self-naming write to the staged GOAL.md and
   HANDOFF.md.
6. **Verify** (sequential): every check in
   [Verification Checks](task-state-compaction-execution/002-layout-keep-rules-and-plan-boundary.md#verification-checks)
   must pass before any swap.
7. **Swap** (sequential): recheck the step 1 hashes. A changed hash means another session wrote: discard the staging
   directory and return to step 1 once. Otherwise rename each staged file over its original, or into place when it has
   none, remove a progress file the split replaced once its archive copy is verified, and remove the staging directory.
8. **Log** (sequential): write `archive/<stamp>--log-entry.md` holding the `C-` entry: the trigger, archive names, line
   counts before and after, ledger counts, and verification result. Append its text to PROGRESS.md, retrying once, then
   write the [baseline](task-state-compaction-execution/003-automatic-trigger.md#when-a-folder-is-due). If writing or
   the retry fails, end as `log-pending`.
9. **Hand over** (conditional, handoff only): name the successor as writer in HANDOFF.md and confirm its resume order.

## Exit

Status (`enum`) is the bracketed name.

- **Success** [`compacted`]: every check passes, the files are swapped, the `C-` entry is appended, and the archive
  holds every original. Outputs: the five state files and the archive, ledger, and log-entry files, all under
  `local-tmp/<slug>/`.
- **Not due** [`not-due`]: step 2 found no trigger holding. Nothing changed.
- **Stale** [`stale`]: a step 7 hash differed, and nothing was replaced. One retry from step 1; a second stale result
  stops the run.
- **Verification failed** [`failed`]: nothing was swapped, so the originals stand. The staging directory stays for
  review, and the failed check is reported.
- **Swap failed midway** [`failed-swap`]: restore each replaced file from its archive copy, remove each state file the
  swap newly created, and stop. The progress file stays.
- **Log pending** [`log-pending`]: the swap and the archive stand. The next session appends the owed entry in
  `archive/<stamp>--log-entry.md` to PROGRESS.md before any other write, unless PROGRESS.md already holds that stamp.
- **Secret found** [`secret-found`]: stop at once, from step 1, step 6, or the writer's reading, and write no further
  copy. Move, never delete, each copy that holds the hit, staged, newly archived, or older, into `quarantine/<stamp>/`.
  Report each path and line number, never the value. Originals stay in place; the owner decides on rotation and removal.
- **Scan unavailable** [`scan-unavailable`]: the scanner did not run, or returned an exit other than 0 or 1. Nothing is
  copied or moved, and reading the files does not stand in for the scan.

## Example Usage

```text
Run task-state-compaction-execution on local-tmp/<task-slug>/.
```

## Related Workflows

- [Dev Artifact Clean-Up](dev-artifact-clean-up.md) removes the folder when the task ends.
- [Plan Handover and Takeover](../plan/plan-handover-and-takeover.md) hands over a plan, not scratch state.

## Modules

1. [Decisions, Resume, and Writes](task-state-compaction-execution/001-decisions-resume-and-writes.md)
2. [Layout, Keep Rules, and Plan Boundary](task-state-compaction-execution/002-layout-keep-rules-and-plan-boundary.md)
3. [Automatic Trigger](task-state-compaction-execution/003-automatic-trigger.md)
