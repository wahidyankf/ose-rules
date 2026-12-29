---
description: >-
  Requires every learning to reach a durable owner or be discarded with a reason, and fixes the sequence that closes a
  plan.
when_to_use: >-
  Use when routing Learnings entries before closing a plan, or when setting a PP to Done.
---

# Knowledge Capture and Archival

[Back to Project Plan Convention](../plans.md)

## Learnings Is Transient

The Learnings section on a PP's main page, or the Notes of a local plan file, is a holding area. It exists so that a
discovery made mid-execution has somewhere to go immediately, without stopping to decide where it belongs.

Deciding where it belongs is deferred, not skipped. Before a plan closes, every entry is resolved: promoted to a durable
owner, or discarded with a reason. "Interesting, keep it here" is not a resolution.

## Durable Owners

An entry is promoted to exactly one owner:

| Owner                   | Fits when the learning is                                   |
| ----------------------- | ----------------------------------------------------------- |
| governance              | a rule that should now bind future work                     |
| specification           | a behaviour that should be stated where behaviour is stated |
| test                    | a case that should fail if the thing regresses              |
| code comment            | context a future reader needs at that exact line            |
| permanent documentation | something a user or operator needs to know                  |
| follow-up report        | work worth considering but out of this plan's scope         |

One owner, not several: copies drift, and nothing says which is authoritative. A discard is also a resolution and
carries its reason, such as "specific to this plan" or "already covered by a named rule".

## Follow-Ups

A learning that describes work becomes a follow-up report: an issue in the owning project's tracker where one exists,
otherwise a named item in the report to the owner, deduplicated against existing ones. It never extends the finished
plan's scope, and it becomes a PP only when the owner asks, per [Planning Tiers](001-planning-tiers-and-local-plans.md).

## Execution Review Precedes Closing

Before a PP is closed, its execution is reviewed against its substantive phases in a fixed order, and the review returns
a terminal verdict, kept in the run's working ledger and written on no plan page, per
[Check Records](022-check-records.md). Closing is not permitted while any acceptance criterion or delivery unit is
unresolved. Substantive completion and closing stay separate: a plan can be finished and not yet closed; the reverse
must not be possible.

## Resolution Is Not a Tick

An item is resolved when its outcome is recorded, not when its box is ticked: a recovery trigger that never fires stays
unticked under a dated `Not triggered` disposition, and that counts as resolved.

Three dispositions resolve an item or a criterion: **met**, **not applicable**, and **accepted as permanently unmet**.
The third is for a plan finished except for evidence that no longer exists to be taken. When current behaviour still
establishes the criterion, it is met instead, per
[Current Behaviour Over Past Proof](../../../development/quality/evidence/current-behaviour-over-past-proof.md). It
holds only when all of these do:

1. the evidence is unobtainable rather than unobtained, and the disposition says why;
2. the plan's owner accepts it, as a dated statement naming what was put to them and what they chose, never the
   executor;
3. the requirement keeps its wording, so the gap stays legible;
4. the box stays unticked, because a tick means met; and
5. the execution review confirms each acceptance in its verdict.

## The Closing Sequence

Closing is one transaction, in this order:

1. confirm the execution verdict permits it, read as [Check Records](022-check-records.md#reading-a-record) says;
2. bring the design documents and System Landscape of what the plan changed up to date, or record that nothing in them
   changed, per [Design Documents](../design-documents.md);
3. set the PP's status line to `Status: Done`; and
4. correct every live statement that still describes the plan as active.

A local plan file closes by the same sequence, run by whoever closes it: the design-document check in step 2 and the
read-back apply to it alike.
