---
name: 001-execution-dag-status
description: >-
  The Execution DAG's state styles, the in-progress line that records a running step, and the update rule, applied after
  every progress write to a Project Plan's Delivery page.
when_to_use: >-
  Use during Plan Execution when a progress write may change a step's state on a Project Plan's Delivery page.
---

# Plan Execution — Execution DAG Status

[Back to Plan Execution](../plan-execution.md)

Step 7 of the parent workflow keeps a Project Plan's Execution DAG current. The diagram draws one box per step, so a
reader sees which steps are not started, running, or done.
[Execution Graph and Worktrees](../../../conventions/structure/plans/015-execution-graph-and-worktrees.md) requires the
one diagram; this module sets its state styles and how each state is recorded on the page.

## State Styles

A step's state is derived from the Delivery page alone, checked in this order:

- **Done:** the step meets the
  [Delivery Contract](../../../conventions/structure/plans/004-delivery-contract.md#criteria) definition: its
  checkpoints are ticked with proof, its invariants hold, and its exit criteria pass. Fill `#1B5E20`, white text,
  `#808080` outline, and the label ends `✓ (done)`.
- **Running:** the step is not done, and it has a ticked checkpoint or an in-progress line. Fill `#F0E442`, black text,
  black outline, and the label ends `▶ (running)`. A paused step is running.
- **Not started:** neither of the above. Unchanged: the diagram's default style.

Each box takes one of two named classes, `running` or `done`, and the diagram declares its default class for the not
started style, which the palette requires. The colours are the scoped exception in
[Colour Accessibility](../../../conventions/writing/color-accessibility.md#scoped-exception-plan-status). The state word
and its mark in each label carry the state too, so colour never carries it alone.

## Recording a Running Step

Each state shows on the page, so every reader derives the same one.

- **Start:** before any work on a step begins, or any agent is dispatched for it, its first progress write adds an
  in-progress line under the step's heading, `In progress: <checkpoint name>`, in its own write. The diagram then
  updates in a further write, and no checkpoint is ticked before both.
- **Pause:** the line stays and gains `; paused: <reason>`. A paused step keeps its line, so it shows running.
- **Done:** once the step meets the definition above, its last tick is one write. Removing the in-progress line is a
  further write, as update rule 2 requires.

## Key

Every diagram has a one-line key beneath it:

> Key: not started uses the default style; running (yellow fill, black outline, label ends `▶ (running)`) has a ticked
> checkpoint or an in-progress line and is not done; done (dark green fill, grey outline, label ends `✓ (done)`) meets
> the Delivery Contract's definition.

## Update Rule

1. After each progress write, recompute every step's state from the Delivery page: its checkpoint ticks, its in-progress
   line, and its exit criteria.
2. Make each progress write (a start line, a tick, or a removal) its own write, and update the diagram in a further
   write, never inside the progress write. Step 6 orders the writes, and the diagram write is read back like any other.
3. Give the diagram an accessible title and description (`accTitle` and `accDescr`), as the
   [Diagrams](../../../conventions/writing/diagrams.md) convention requires. Before the write, wrap the draft in a
   `mermaid` code fence, pipe the fenced fragment to `./rhino md mermaid validate --file -`, and write only when the
   output reports `checked 1 diagram` and exits 0. Read the page back after the write.
4. Keep each node label within the 32-grapheme limit, splitting it with `<br/>` where needed. A running or done label
   ends with its mark, and a split may fall just before the mark.

A local plan has no Delivery page and no diagram, so this module does not apply to it.

Enforcement: covered for the Mermaid rules. `./rhino md mermaid validate` checks the default class, the accessible title
and description, each fill against the declared palette, colour declared outside a class, and label length. A diagram
type it does not check passes as `checked 0 diagrams`, which is why update rule 3 requires `checked 1 diagram`. It does
not reject a theme directive, so review checks for one. Unenforced by decision: that each box matches the Delivery page,
the key, and the in-progress line, and that each running or done label ends with its mark. Review verifies those.
