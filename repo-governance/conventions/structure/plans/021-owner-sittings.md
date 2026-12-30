---
description: >-
  Requires a plan to gather every owner action into one sitting in its first step and one at the end, listed in one
  table before the Delivery page's phases, so no step between them waits for the owner.
when_to_use: >-
  Use when writing or reviewing a Delivery page that holds an approval, a choice, a key or account to create, an input
  to write, or a check on the owner's own device.
---

# Owner Sittings

[Back to Project Plan Convention](../plans.md)

A plan gathers its human steps. Every owner action that can be done before the work (an approval, a choice, creating a
key or an account, writing an input) goes into one owner sitting at the start of the plan, in its first step. An owner
action that can only happen on the finished result (installing and checking on the owner's own device, a final approval)
goes into one sitting at the end. Between the sittings no step waits for the owner: a check that an earlier step leaves
for the end is a deferred owner check, which blocks only its checkpoint in the closing sitting and never the step that
built the thing.

A deferred owner check leaves the building step's exit criteria together with its checkpoint, so the closing checkpoint
owns that proof and the steps that depend on the building step do not wait.

The Delivery page lists both sittings in one table before its phases: when, what the owner does, and the checkpoints.
Where an owner action truly cannot move, the plan says why, it stays, and the table names it.

An owner who is asked once at the start and once at the end can leave the work to run in between.

## Observations

- **Followed:** every `Owner action` of the Delivery page is in the first step or in the closing sitting, and the table
  lists each.
- **Also followed:** an owner action that cannot move stays in its step, the plan says why, and the table names it.
- **Violated:** an owner action sits in a middle step and blocks the steps after it, although it could have been done up
  front or deferred.

## Enforcement

Unenforced by decision: no check in this catalog reads a wiki. The Delivery question of the
[plan quality gate](../../../workflows/quality/plan-quality-gate.md) asks it, and its checker reports an owner action in
a middle step, one the table does not list, or one that stays in place with no stated reason. Each is a finding rated
`MEDIUM`.
