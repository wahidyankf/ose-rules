---
name: plan-handover-and-takeover
description: >-
  Writes a resumable handover record before unfinished plan work changes hands, and on resumption discovers, adopts, and
  cleans up every trace of the plan.
when_to_use: >-
  Use when unfinished PP or local plan work passes to another session, agent, or person, or a possibly partly worked
  plan resumes.
---

# Plan Handover and Takeover

## Entry

Handover: unfinished plan work is leaving its session, agent, or person; a finished plan is closed instead. Takeover: a
plan resumes unconfirmed whether already worked; one executing in the right worktree this session continues.

- `mode` (`enum`: `handover`, `takeover`; required).
- `plan` (`string`, required): a PP id or a local plan file.
- `repositories` (`string`, optional): extra candidate repositories.

## Sequence

Handover runs steps 1–4, takeover 5–12. Both key on the plan identifier (the lowercase PP id, or the local file's slug)
and track each probe, anomaly, and cleanup candidate as its own task per
[Task Tracking](../../development/agents/task-tracking.md).

1. **Gather verified state per repository:** checkout, branch, head, uncommitted changes, pull request and pipeline
   status, and checkpoint counts, re-checking anything possibly stale.
2. **Write the record in fixed section order:** one-line status; verified per-repository state; next steps naming the
   checkpoint and first command; active user rule decisions with statement, scope, source, and status, or `None` after
   checking; learned constraints and why they bite; files touched, or where listed; and settled choices not to reopen.
   Every section is present. The record copies no checklist or ticks: the plan stays the one progress record.
3. **Save it dated and named by plan identifier** in the scratch location, keeping earlier records.
4. **Report the path** of the non-empty record.
5. **Re-read the instructions and reconcile active rule decisions** before resuming; stop on an unresolved conflict.
6. **Read the newest handover record as a lead** narrowing probes but proving nothing.
7. **Fix the candidates:** this repository, any the plan or a handover names, and `repositories`.
8. **Probe each candidate, persisting every hit to the takeover report:** linked worktrees, local and remote branches,
   pull requests in any state, and the plan's status, ticks, and page revisions. Judge nothing stale.
9. **Classify each repository into one bucket:** nothing found; delivered (the plan closed and
   [landed](../../conventions/structure/plans/009-portability.md#what-landed-means), every found pull request merged);
   live (partial ticks, nothing contradicting); or anomaly. Evidence fitting no bucket or two, or self-contradicting (a
   worktree without its branch, two worktrees for one plan), is an anomaly: stop and report it.
10. **Adopt live work.** Enter its worktree or create one from its branch, never trunk. Uncommitted changes await the
    user's direction, never stashed or discarded; rebase conflicts follow the [owned task sync contract][task-sync].
    Every changed path is unattributed until branch history rebuilds the touched-file record. Reuse an existing pull
    request; tick a checkpoint only from cited discovery evidence.
11. **Clean up only after classification,** under [Dev Artifact Clean-Up](../maintenance/dev-artifact-clean-up.md).
    Anomalies are never cleaned; anything unproven idle stays and is reported.
12. **Hand each live or plan-owning nothing-found repository to [Execution](plan-execution.md).**

## Exit

Handover: a non-empty record (`file`, `handovers/<date>__<plan>.md` in the scratch location per
[Temporary Files](../../conventions/structure/temporary-files.md)), its path reported. Takeover: every candidate
classified, each leftover removed or kept with a stated reason. An anomaly awaits the user, and its repository is
neither cleaned nor handed off until resolved.

## Example Usage

```text
Run plan-handover-and-takeover with mode handover and plan "WEBP-APP-SHP-PP-2026-0007".
```

## Why a Handover Is Only a Lead

A checklist records what is done, not what is safely half-done or which lessons cost; the record carries both. Any later
touch stales it, so takeover verifies everything, bounded by its fixed candidate set. This workflow implements
[Evidence Over Assertion](../../principles/evidence-over-assertion.md) and
[Explicit Over Implicit](../../principles/explicit-over-implicit.md).

[task-sync]: ../../development/workflow/no-destructive-git-operations/001-authorized-task-branch-sync.md
