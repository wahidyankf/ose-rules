---
name: plan-propagation
description: >-
  Repairs the rows of a frozen plan-quality ledger inside one Project Plan, without changing its outcome or inventing a
  decision; the plan family's sole writer.
when_to_use: >-
  Use when the Plan Quality Gate hands over a frozen ledger, or when someone explicitly names rows of one to repair.
---

# Plan Propagation

## Contract

This is the `plan` family's sole writer, under
[Sole-Writer Propagation](../../development/workflow/sole-writer-propagation.md).

## Scope

The pages and attachments of the one PP the gate froze, per [Project Plans](../../conventions/structure/plans.md).
Nothing outside it: not the code the plan describes, nor another plan. A local Bug-Fix Plan file is its own scope, read
as the [gate](plan-quality-gate.md#inputs) maps it.

## Executor

`plan-fixer`, loading the `plan-creating-project-plans` skill, and the `plan-writing-gherkin-criteria` skill when a row
concerns acceptance criteria. `plan-maker` authors plans; `plan-fixer` only repairs ledger rows.

## Row Verification

A row closes when rereading the PP answers the row's question, such as a criterion now testable or a checkpoint now
executable in dependency order. Each ledger row ends `resolved`, `not-resolved`, `not-applicable`, or `needs-decision`,
with evidence.

## Family Rules

### Entry

The [Plan Quality Gate](plan-quality-gate.md) hands over a frozen ledger, or an explicit request names its rows.

- `plan` (`string`, required): the PP id, or local Bug-Fix Plan file path, the ledger was frozen against.
- `findings` (`file`, required): the frozen ledger.

### Sequence

1. **Confirm the plan is the one audited** by comparing each page's revision with the one the ledger records, per
   [Revisions](../../conventions/structure/plans/012-revisions.md). A PP changed since the ledger froze ends the run
   `input-changed`, with nothing edited.
2. **Repair within the plan's own decisions.** Rewrite an untestable criterion as a testable one, reorder or split a
   checkpoint, or copy a decision the plan already states into the page that needs it. A repair never changes the plan's
   stated outcome, scope, or acceptance, and writes no record of the check on any page, per
   [Check Records](../../conventions/structure/plans/022-check-records.md).
3. **Leave policy to the owner.** A row whose repair needs a decision the plan does not state is `needs-decision`. The
   owner settles it through the `grill-me` skill after the verdict, never inside a cycle.
4. **Verify each row** as Row Verification states, reading the page back after each write.

### Exit

Outputs: `status` (`enum`: `no-change`, `landed`, `partial`, `input-changed`) and the ledger, each row with its status
and evidence. Here `landed` means written and read back. A rerun on unchanged inputs changes nothing.

## Example Usage

```text
Run plan-propagation on WEBP-APP-SHP-PP-2026-0007 with the ledger the plan quality gate froze.
```

## Related Workflows

- [Plan Quality Gate](plan-quality-gate.md) judges the plan and hands its blocking rows here.
- [Planning](../plan/plan-planning.md) authors the plan this workflow repairs.
