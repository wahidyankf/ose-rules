---
description: >-
  Fixes the three planning tiers, the shape of a local plan file, and that a Project Plan is created only when the owner
  asks and is never suggested by an agent.
when_to_use: >-
  Use when deciding how to plan a piece of work, or when resuming a local plan file.
---

# Planning Tiers and Local Plans

[Back to Project Plan Convention](../plans.md)

Planning has three tiers. Who must resume or read the work decides the tier; its size alone does not.

1. **Harness plan mode** for work that finishes in one session. It needs no file and no record.
2. **A local plan file**, `local-tmp/plan-<slug>.md`, when another session may resume the work. It is scratch: never
   tracked in git.
3. **A Project Plan (PP) in the wiki**, only when the owner asks for one. When work is large and the owner did not ask,
   the agent writes a local plan and does not suggest a PP.

No repository holds a plan folder, and no agent creates one.

## The Local Plan File

A local plan file holds six sections, in this order:

- **Goal**: the outcome and what it touches.
- **Entry criteria**: what must hold before the work starts.
- **Checkpoints**: the milestones to pass, in order, each with its proof.
- **Invariants**: what must stay true throughout.
- **Exit criteria**: the pass or fail checks that say the work is done.
- **Notes**: progress, surprises, and learnings, written as they happen.

It has no id, no status line, no quality gate, and no execution check. A
[Bug-Fix Plan](019-bug-fix-plan.md#local-plan-file-form) held in a local file adds four sections and is the one local
file that passes the quality gate before execution. The file is the progress record of the run, so a resumed run reads
it and continues. Its checkpoints follow the discipline of the [Delivery Contract](004-delivery-contract.md): an agent
does every checkpoint, the file names its safety steps, and the stop cases of
[Plan Execution](../../../workflows/plan/plan-execution.md) apply.

Both a PP and a local plan file run through that one execution workflow.

## Creating a Project Plan

A PP is created or changed only when the owner asks, per
[Authorization and Execution Record](010-authorization-and-execution-record.md), which names the one standing request.
Plan mode alone authorizes none.

## Principles

This module implements [Minimal Sufficiency](../../../principles/minimal-sufficiency.md), because each piece of work
gets the lightest record that still lets it be resumed, and
[Explicit Over Implicit](../../../principles/explicit-over-implicit.md), because a PP exists only on a stated request.
