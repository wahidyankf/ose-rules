---
name: compacting-task-state
description: >-
  Compacts the state folder of a long-running task under local-tmp into five current files, archiving each original
  verbatim first.
when_to_use: >-
  Use when a task's state file passes 1,000 lines, before a handoff, when the owner asks for compaction, or when
  resuming from a compacted folder.
---

# Compacting Task State

## Purpose

This skill runs the
[Task State Compaction Execution](../../../repo-governance/workflows/maintenance/task-state-compaction-execution.md)
workflow on one task's folder, `local-tmp/<slug>/`. It names what to keep, what to summarise, and how to prove that
nothing was lost. The workflow holds the full sequence.

## Rules

- **One writer**: only the session that HANDOFF.md names writes the state files. A takeover needs the owner's recorded
  confirmation.
- **Scan, then archive**: before any copy, run
  `scripts/public-safety/outbound-preflight.sh --surface baseline --file-list <list>` from the repository root over
  every original, each file in `archive/`, and the progress file when one exists. Exit 0 continues; exit 1 ends the run
  as Secret found; any other exit ends it as Scan unavailable, with nothing copied. Then copy each original into
  `archive/` and compare bytes. Never overwrite an archived file.
- **Quarantine, never delete**: a secret hit moves each copy that holds it into `quarantine/`, and the owner decides.
  Report its path and line number only, never its value.
- **Keep losslessly**: the verbatim goal; every owner instruction and approval with its scope and date; superseded
  instructions, marked with the statement that replaced them; exceptions; security limits; open items; blockers;
  in-flight checkouts with their SHAs; the file-touch ledger; every compaction entry; and the facts needed to resume.
- **Summarise only done items that cite a SHA or PR.** Every other item keeps its full text.
- **Oversize is logged, not failed.** A file held above the limit only by records the Keep Rules keep verbatim passes
  verification, and its log entry names it.
- **Plan progress stays on the plan.** A plan's checklist, its ticks, and its status never go into the state files.
- **Single progress file**: when the folder holds one progress file, scan and archive it like any original, then split
  it into the five files in staging, by the workflow's map (step 5).
- **Verify before any swap.** When verification fails, the originals stay in place. A secret hit found during
  verification ends as Secret found.
- **Write only the five state files**, new archive entries, the staging directory, and quarantine. Never change another
  session's files.
- **Keep secrets out.** When one turns up, stop and report its path and line number only, never its value.

## When to Compact

- A state file passes 1,000 lines.
- A handoff to another session is about to start.
- The owner asks for compaction.

## Resuming

Read HANDOFF.md, GOAL.md, DECISIONS.md, and TODO.md, then the last 50 lines of PROGRESS.md. Before the first action,
re-read the repository's canonical instructions and reconcile the recorded rule decisions against them, per
[Surviving Compaction and Handoff](../../../repo-governance/development/agents/task-tracking/002-direction-and-continuity.md#surviving-compaction-and-handoff).

## Pending Decisions

A pending decision blocks only the items that name it. Record it in DECISIONS.md with two to four exclusive options, and
wait for the owner's answer there. Other items continue.
