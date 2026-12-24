---
name: 001-decisions-resume-and-writes
description: >-
  Explains why a pending decision never stops a task compaction, how a writer is named and taken over, why a resumed
  session reads before it acts, and why only the writer changes the state folder.
when_to_use: >-
  Use during Task State Compaction when a pending decision blocks an item, when a session resumes or takes over a
  compacted folder, or when deciding what a compaction may write.
---

# Task State Compaction — Decisions, Resume, and Writes

[Back to Task State Compaction](../task-state-compaction-execution.md)

## A Pending Decision Never Stops the Task

A `T-` item that waits on a pending decision names it as `depends: P-<id>`, and every other item continues. A `P-`
record gives two to four exclusive options and keeps the open and discussion alternatives that
[Decision Gates](../../../development/agents/planning-capabilities/003-decision-gates.md) requires. When the owner
answers, the answer moves to GOAL.md as an `O-` record with its scope and date, and the `P-` record closes with a
pointer to it.

## A Resumed Session Reads Before It Acts

A resumed session reads HANDOFF.md, GOAL.md, DECISIONS.md, TODO.md, and the last 50 lines of PROGRESS.md. If
`archive/<stamp>--log-entry.md` exists and PROGRESS.md does not hold its stamp, it appends that entry first, per the
log-pending exit. Before its first action, it re-reads the repository's canonical instructions and reconciles the
recorded rule decisions against them, per
[Surviving Compaction and Handoff](../../../development/agents/task-tracking/002-direction-and-continuity.md#surviving-compaction-and-handoff).

## Naming and Taking Over the Writer

HANDOFF.md names its writer by a session label: a short name the writer chooses and records there when it starts. A
label is never a host, user, or path. A session whose label is not the one named stops and reports.

A takeover after a lost session needs the owner's confirmation. The taking-over session quotes that confirmation
verbatim in an `O-` record in GOAL.md, and writes its own label in HANDOFF.md. It does both in this order: scan (step
1), archive GOAL.md and HANDOFF.md (step 3), then the two writes. It then takes the step 1 hashes of those two files
again, so step 7 compares them with the files as the takeover left them. Step 5 builds the staged copies of those two
files from the archive copies and applies both writes to them, so the swap keeps them. Self-naming, when HANDOFF.md
names no writer, follows the same order. A break without the owner's confirmation is reported, not taken over.

## Only the Writer Changes the Folder

This workflow writes only the five state files, new `archive/` entries (the ledger and the log-entry file included),
`staging-<stamp>/`, and `quarantine/<stamp>/`, plus a temporary scan list outside the folder. It leaves every other file
in the folder as it finds it, including files another session appends to. It never deletes the folder. Its only removals
are the staging directory after a swap or after a stale hash, the progress file after the split, state files a failed
swap created, and the temporary scan list on every exit, each once its replacement, restore, or completion is verified.
The takeover writes in the section above are the one exception, and they happen only after the owner's confirmation. A
secret hit moves each copy that holds it into `quarantine/`, so nothing is lost before the owner decides. Removing the
folder happens only at task end, under [Dev Artifact Clean-Up](../dev-artifact-clean-up.md).
