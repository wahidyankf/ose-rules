---
name: 001-decisions-resume-and-writes
description: >-
  Explains why a pending decision never stops a task compaction, why a resumed session reads before it acts, and why
  only the writer changes the state folder.
when_to_use: >-
  Use during Task State Compaction when a pending decision blocks an item, when a session resumes from a compacted
  folder, or when deciding what a compaction may write.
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

A resumed session reads HANDOFF.md, GOAL.md, DECISIONS.md, TODO.md, and the last 50 lines of PROGRESS.md. Before its
first action, it re-reads the repository's canonical instructions and reconciles the recorded rule decisions against
them, per
[Surviving Compaction and Handoff](../../../development/agents/task-tracking/002-direction-and-continuity.md#surviving-compaction-and-handoff).

## Only the Writer Changes the Folder

This workflow writes only the five state files, new `archive/` entries, and `staging-<stamp>/`. It leaves every other
file in the folder as it finds it, including files another session appends to. It never deletes the folder. Its only
removals are the staging directory after a swap, a progress file the split replaced, and each staged or archived copy
that contains a secret hit under the Secret found exit. A clean archive is never removed. Removing the folder happens
only at task end, under [Dev Artifact Clean-Up](../dev-artifact-clean-up.md).
