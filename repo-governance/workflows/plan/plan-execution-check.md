---
name: plan-execution-check
description: >-
  Evaluates finished execution of a Project Plan in a fixed order and returns the terminal verdict that permits or
  blocks Done.
when_to_use: >-
  Use once every substantive delivery checkpoint of a PP is terminal, before it is set to Done.
---

# Execution Check

## Entry

Every substantive checkpoint on the Delivery page is terminal, and the PP is not yet at `Status: Done`. Post-delivery
cleanup may remain explicitly `pending` under
[Dependency Graph and Recovery](../../conventions/structure/plans/014-dependency-graph-and-recovery.md). A local plan
file has no execution check. The check reads the PP at one frozen revision, per
[Revisions](../../conventions/structure/plans/012-revisions.md).

## Sequence

The evaluation runs in this fixed order. Each step assumes the previous one held, and reordering produces findings that
contradict each other.

1. **Scope.** Did the executed work match the plan's stated scope, with nothing quietly added or dropped?
2. **Requirements.** Is every acceptance criterion terminal, and does its evidence establish it?
3. **Checklist evidence.** Does every completed checkpoint carry a result that matches what the repository now contains?
4. **Gates.** Did every declared gate run and return a terminal result, including those that returned findings?
5. **Cleanup.** Is all cleanup due before closing complete and proven, and is later cleanup recorded as `pending`?
6. **Knowledge capture.** Is every Learnings entry resolved to a durable owner or discarded with a reason?

Where a step asks for past proof that can no longer be produced, judge the recorded observation of current behaviour
that replaces it, per
[Current Behaviour Over Past Proof](../../development/quality/evidence/current-behaviour-over-past-proof.md). A missing
past record alone is not a finding.

## Exit

One terminal verdict is returned to the caller and entered in the execution run's working ledger. No plan page records
it, per [Check Records](../../conventions/structure/plans/022-check-records.md). Setting `Status: Done` proceeds only on
a verdict that permits it. The verdict does not claim that pending post-delivery cleanup is complete; the task stays
open until that cleanup is verified and recorded.

## Done Is Blocked, Not Warned

An unresolved acceptance criterion, an unproven pre-closing cleanup, or an unrouted learning blocks `Done` outright.
This check judges finished execution and is not a quality gate, so the advisory verdicts of the
[Quality Gate Contract](../../development/workflow/quality-gate-contract.md) do not cover it.

A PP at `Status: Done` reads as finished, and that is the whole signal the status carries. Marking an unfinished plan
`Done` destroys that meaning for every PP already carrying it. Resolve the blocking item and re-run the check; there is
no partial closing.
