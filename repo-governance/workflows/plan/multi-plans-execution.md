---
name: multi-plans-execution
description: >-
  Schedules several Project Plans into one pass: a dependency graph, worktree-lock and HIPPO-bounded overlap,
  failing-plan quarantine, and cross-plan knowledge capture.
when_to_use: >-
  Use when two or more Project Plans should run together in one scheduled pass.
---

# Multi-Plans Execution

## Entry

Two or more PPs are named. A quality-gate verdict is read from the gate's ledger, per
[Check Records](../../conventions/structure/plans/022-check-records.md#reading-a-record); a missing one is recorded in
the run's ledger as `plan-quality-gate: not run (manual-only)`, never a stop.

- `plans` (`string`, required): PP ids, or a status selector (`all-in-progress`, `all-ready`, `all`) with the
  collection, exclusions optional.
- `max-active-worktrees` (`number`, optional, default `5`, never above five): the most worktrees or branches the run
  holds at once, per
  [Concurrency](../../development/agents/subagent-orchestration/001-concurrency.md#worktrees-and-branches); the width N
  adapts below it.
- `run-issue` (`number`, optional): a per-run Issue mirroring the ledger; without one, open it first and record its
  number as the claim.
- `mode` (`enum`: `execute`, `schedule-only`; optional, default `execute`).

## Sequence

1. **Resolve and freeze the scope.** Resolve the selector once, echo the set, never re-expand.
2. **Record verdicts in the run's ledger and prove access.** Verdicts are advisory. Confirm access per
   [Access](../../conventions/structure/plans/010-authorization-and-execution-record.md#access-before-execution);
   missing access stops the member. **Proceed only on the caller's confirmation** of set, nodes, and edges.
3. **Parse each Delivery page into nodes:** one per step, with its plan, `Depends on` lines, and resources.
4. **Compute resource sets conservatively:** the paths, repositories, checkout, and PP each step touches. Doubt
   serializes.
5. **Add edges between plans** from each `Depends-on` line; inference never overrides them. A declared cycle stops the
   run as a planning error; unresolved assumptions go to a
   [decision gate](../../development/agents/planning-capabilities/003-decision-gates.md) first.
6. **Write the schedule report:** nodes, edges, sets, overlaps, and why; stop here under `schedule-only`.
7. **Run the ready queue.** A step is ready when its predecessors are complete and no in-flight step shares resources.
   Start worktree steps only within the width N and max-active-worktrees, and after proving no other run holds them.
   Every compute node runs through one HIPPO guard; a deferred node queues and retries, never bypassed. Longest chain
   first. Each step runs as [Execution](plan-execution.md#sequence) runs a step; status, Execution Check, and close stay
   per plan. A machine-bound step waits where the machine lacks its access. Mirror every ledger line to the run Issue:
   claims, leases, overrides, quarantines, cleanup proofs.
8. **Quarantine a failing plan.** A step failing after pursuit quarantines its plan and dependents; independents
   continue, no gate bypassed.
9. **Close each plan** as Execution does, capture and cleanup proof included.
10. **Consolidate cross-plan learnings.** Read the executed plans' Learnings with the schedule report, quarantined ones
    included. A shared theme reaches one owner or is discarded with a reason, per
    [Knowledge Capture](../../conventions/structure/plans/008-knowledge-capture-and-archival.md).

## Goal and Termination

`pass` is the only success: every member `done` per [Execution](plan-execution.md)'s terminal states, reports mirroring
the run Issue, every theme routed or discarded.

## Status Cadence

Send [Execution](plan-execution.md#status-cadence)'s five-line heartbeat every **20 minutes** with cross-plan progress,
plus per-plan progress after each completion or failure. Queued nodes report, never stop.

## Exit

Outputs: per-plan status (`done`, `quarantined`, `partial`) plus schedule and summary reports (scratch per
[Temporary Files](../../conventions/structure/temporary-files.md), mirrored to the run Issue). The run fails with no
buildable schedule: a declared cycle or a missing PP.

## Example Usage

```text
Run multi-plans-execution with plans "WEBP-APP-SHP-PP-2026-0007 WEBP-APP-SHP-PP-2026-0008", max-active-worktrees 2.
```

## The Worktree Ceiling

The run holds worktrees and branches within the ceiling of
[Concurrency](../../development/agents/subagent-orchestration/001-concurrency.md#worktrees-and-branches). The caller may
lower that ceiling for one run and never raise it.
