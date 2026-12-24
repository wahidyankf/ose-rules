---
name: 002-layout-keep-rules-and-plan-boundary
description: >-
  Maps a single progress file onto the five state files, fixes which records each rewrite keeps, and keeps plan progress
  out of the folder.
when_to_use: >-
  Use during Task State Compaction when the folder holds one progress file instead of the five, when a rewrite decides
  what to keep, or when a task is plan-mediated.
---

# Task State Compaction — Layout, Keep Rules, and Plan Boundary

[Back to Task State Compaction](../task-state-compaction-execution.md)

## Splitting a Single Progress File

Outside a plan,
[Task Tracking](../../../development/agents/task-tracking/003-bindings-and-verification.md#outside-a-plan) keeps one
progress file as the written record. Its first compaction splits that file once into the five files, by this map:

| Progress file holds                | Goes to                        |
| ---------------------------------- | ------------------------------ |
| the goal                           | `GOAL.md`, `G`                 |
| owner instructions, rule decisions | `GOAL.md`, `O-`                |
| limits and exceptions              | `GOAL.md`, `L-`                |
| items with their status            | `TODO.md`, `T-`                |
| open questions                     | `DECISIONS.md`, `P-`           |
| blockers, file touches, facts      | `HANDOFF.md`, `B-`, `F-`, `K-` |
| in-flight checkouts                | `HANDOFF.md`, `X-`             |
| writer, resume order, next steps   | `HANDOFF.md`                   |
| dated notes                        | `PROGRESS.md`                  |

The progress file goes through the workflow like any original: scanned in step 1, archived in step 3, and rewritten into
staging in step 5. The writer assigns IDs in progress-file order while building the ledger in step 4. The swap removes
the progress file in step 7, once its archive copy is verified byte for byte.

## Keep Rules

Step 5 keeps every record of the kinds `G`, `O-`, `L-`, `P-`, `B-`, `X-`, `F-`, and `K-`, each `T-` not done with a SHA
or PR, and each `C-` entry verbatim.

- Owner text is quoted verbatim, with its source and date.
- A superseded `O-` record reads `superseded by O-<id>` and quotes the statement that replaced it.
- A done `T-` that cites a SHA or PR collapses to one line: its ID, its outcome, and that SHA or PR.
- A dated note in PROGRESS.md keeps its full text, except that a note recording only such a done item collapses with
  that item.
- HANDOFF.md's resume order and next steps are rewritten to the current state. The superseded text stays in the archive
  copy.

## Plan Progress Stays on the Plan

A plan-mediated task's progress record is its plan, its Delivery page or local plan file, as the
[Delivery Contract](../../../conventions/structure/plans/004-delivery-contract.md#single-progress-surface) sets out.
These state files never copy a plan's checklist, its ticks, or its status, because two written records drift apart.
HANDOFF.md may point to the plan, and its resume order says where to read the status.
