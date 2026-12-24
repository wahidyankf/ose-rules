---
name: 001-execution-dag-status
description: >-
  The Execution DAG's state styles, key, and update rule, applied after every progress write to a Project Plan's
  Delivery page.
when_to_use: >-
  Use during Plan Execution when a progress write may change a step's state on a Project Plan's Delivery page.
---

# Plan Execution — Execution DAG Status

[Back to Plan Execution](../plan-execution.md)

Step 7 of the parent workflow keeps a Project Plan's Execution DAG current. The diagram draws one box per step, so a
reader sees which steps are not started, running, or done.
[Execution Graph and Worktrees](../../../conventions/structure/plans/015-execution-graph-and-worktrees.md) requires the
one diagram; this module sets its state styles.

## State Styles

- **Not started:** no checkpoint of the step has begun. Unchanged: the diagram's default style.
- **Running:** a checkpoint of the step is being executed now. Fill `#F0E442`, black text, black outline, and the label
  ends `(running)`.
- **Done:** every exit criterion of the step is ticked. Fill `#1B5E20`, white text, `#808080` outline, and the label
  ends `(done)`.

Each box takes one of two named classes, `running` or `done`, and the diagram declares its default class for the not
started style, which the palette requires. The colours are the scoped exception in
[Colour Accessibility](../../../conventions/writing/color-accessibility.md#scoped-exception-plan-status). The state word
in each label carries the state too, so colour never carries it alone.

## Key

Every diagram has a one-line key beneath it:

> Key: not started uses the default style; running (yellow fill, black outline) is being executed; done (dark green
> fill, grey outline) has all exit criteria ticked.

## Update Rule

1. After each progress write, recompute every step's state from the Delivery page: its checkpoint ticks and its exit
   criteria.
2. Update the diagram in its own write, after the checkpoint's tick, never inside the tick's write. Step 6 orders the
   writes, and the diagram write is read back like any other.
3. Give the diagram an accessible title and description, as the [Diagrams](../../../conventions/writing/diagrams.md)
   convention requires. Validate the draft before the write: pipe it to `./rhino md mermaid validate --file -`, and read
   the page back after the write.
4. Keep each node label within the 32-grapheme limit, splitting it with `<br/>`.

A local plan has no Delivery page and no diagram, so this module does not apply to it.
