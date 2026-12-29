---
description: >-
  Fixes the six-step order of the execution review and makes its verdict the precondition for setting a plan to Done.
when_to_use: >-
  Use once every substantive delivery checkpoint is terminal and closing the plan is the next step.
---

# Execution Review

Execution review runs once, after every substantive delivery checkpoint is terminal and before the plan is set to Done.
It is performed by [`plan-execution-check`](../../../workflows/plan/plan-execution-check.md).

## The Fixed Order

| #   | Step               | Asks                                                                                 |
| --- | ------------------ | ------------------------------------------------------------------------------------ |
| 1   | scope              | did the executed work match the stated scope, with nothing quietly added or dropped? |
| 2   | requirements       | is every acceptance criterion terminal, and does its evidence establish it?          |
| 3   | checklist evidence | does every completed checkpoint carry a result that matches the repository's state?  |
| 4   | gates              | did every declared gate run and return a terminal result?                            |
| 5   | cleanup            | is cleanup due before closing proven, with later cleanup marked pending?             |
| 6   | knowledge capture  | is every learning promoted to a durable owner or discarded with a reason?            |

The order is fixed because each step assumes the previous one held. Checking evidence before checking scope produces
findings about work that should not have been done — technically correct, and useless. Checking cleanup before checking
gates can pass a repository that is tidy and unverified.

Reordering does not merely change the sequence of findings; it changes which findings are reachable at all.

## Terminal Verdict

The review returns one terminal verdict to its caller, which keeps it in the run's working ledger and writes it on no
plan page, per [Check Records](../../../conventions/structure/plans/022-check-records.md). Setting `Status: Done`
proceeds only on a verdict that permits it.

An unresolved acceptance criterion, unproven cleanup due before closing, or unrouted learning blocks `Done`. Required
post-delivery cleanup is marked `pending`, not `met`, and does not block closing; it remains open until actual cleanup
is verified in the final delivery record. The review follows the precise cleanup and completion rules in
[Execution Check](../../../workflows/plan/plan-execution-check.md).

## Why Review and Closing Are Separate Steps

Closing is mechanical: bring the design documents up to date or record that nothing in them changed, set the status line
to `Status: Done`, correct every live statement that still describes the plan as active, and read it back, confirming
`Status: Done` and that the design documents match or record that nothing changed. Nothing moves. It is the kind of step
that gets done quickly and without much thought, which is exactly why the thinking has to happen before it and be
recorded as a verdict.

Merging the two would make the judgement a side effect of the status change. In practice that means the judgement is
skipped, and the plan is closed because closing was the task.
