---
description: >-
  Gives every checkpoint to an agent, replaces human approval with safety steps, closes the set of cases that stop a
  run, and rules out significance as a reason.
when_to_use: >-
  Use when writing a checkpoint that needs credentials, approval, or carries risk, or when a run is about to stop for
  its owner.
---

# Executor Authority

An agent does every checkpoint of a plan. Delivery pages carry no executor labels, except `Owner action` on a checkpoint
only the owner can do, placed as [Owner Sittings](../../../conventions/structure/plans/021-owner-sittings.md) says.

## Safety Steps Replace Human Approval

A checkpoint that is consequential, irreversible, expensive, or public-facing is not handed to a person for approval. It
gets safety steps the agent performs and proves:

- **evidence** proportionate to the stakes, recorded rather than asserted;
- **reversibility**: a backup, dry run, or stated rollback thought through before the step runs; and
- **authorization**, granted once, explicitly, and recorded, per
  [Authorization](../../../conventions/structure/plans/010-authorization-and-execution-record.md), rather than requested
  at each step.

A step that has those is safe to execute. A step that lacks them is not made safe by a human signature; a person who
ticks it because it looked right has added a signature, not evidence.

Safety steps never loosen an existing control. Security conventions, leak review, waiting periods, and branch protection
apply to an agent exactly as written.

## When a Run Stops for the Owner

The set is closed. A run stops only when:

| Case                                 | Why the agent cannot settle it                     |
| ------------------------------------ | -------------------------------------------------- |
| a safety step cannot be met          | the protection the step relies on is not there     |
| a rollback fails                     | the system is no longer in a known state           |
| the run lacks the access it needs    | the agent cannot obtain it                         |
| a repository rule requires the owner | the rule reserves that action or decision for them |

Significance is not a case. The stop names the checkpoint, what was tried, and what would unblock it.

## Uncertainty Becomes a Bounded Checkpoint

Where the outcome is genuinely uncertain, the checkpoint states a predeclared fallback: what is attempted, how many
attempts, and what happens at the ceiling.

The fallback is decided when the plan is written. Deciding it at the ceiling means deciding it under exactly the
conditions that produce bad decisions: partial information, sunk effort, and pressure to continue.
