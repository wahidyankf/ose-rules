---
description: >-
  Fixes the answer to how far a plan or long task has got: done against remaining per phase, as a horizontal bar chart,
  counted from the live record.
when_to_use: >-
  Use when the owner asks how far a plan or long task has got, or how much of it remains.
---

# Progress Answers

When the owner asks how far a plan or long task has got, answer with a horizontal bar chart of done against remaining.

The reason: a chart shows where the work stands at a glance, which prose does not.

- **Rows.** One row per phase, or per natural group where there are no phases. Items that belong to no phase or group
  share one last row, `Other`.
- **Headline.** State done and total in the chart title and in the text. A plan's title reads
  `<plan id>: checkpoints done vs remaining (<done>/<total>)`, in the language of the question; another task's title
  names the task in the same form.
- **Tool.** Use the harness's chart tool where it has one: horizontal bars, the phase as the category, done and
  remaining as the values, summed per phase. Where it has none, give the same columns as a short table: phase, done,
  remaining.
- **Counts.** Read them from the live source of record at that moment, never from memory or an earlier message. For a
  plan, that is the checkboxes on its [Delivery page](../../../conventions/structure/plans/004-delivery-contract.md), or
  in its file for a local plan; outside a plan, it is the record
  [Outside a Plan](003-bindings-and-verification.md#outside-a-plan) requires.
- **Limit.** Say in one line what the chart does not cover.

One harness's call looks like this, in Claude Code with a chart plugin that registers the tool:

```binding-example
mcp__easel__chart  form: bars  x: phase  y: [done, remaining]  combine: sum
title: "<plan id>: checkpoints done vs remaining (<done>/<total>)"
```

## Verification

This rule is unenforced by decision: a reply lives in the session, where no gate can see it. Review sets the answer
beside the source of record. A violation is an answer with no chart or table, a count that differs from the record at
that time, a missing total, or a missing limit line.
