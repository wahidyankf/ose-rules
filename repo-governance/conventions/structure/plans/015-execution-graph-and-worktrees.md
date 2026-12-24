---
description: >-
  Requires one vertical execution diagram of every step with short summaries, a stated degree of parallelism, and a
  worktree named for each step.
when_to_use: >-
  Use when drawing a Delivery page execution DAG, choosing how many steps run at once, or assigning worktrees to steps.
---

# Execution Graph and Worktrees

[Back to Project Plan Convention](../plans.md)

## One Execution DAG

The Delivery page carries exactly one vertical Mermaid diagram, `flowchart TD`, of every step, generated from the steps'
`Depends on` lines. Each box shows the step id and a short plain-words summary, such as `2.1.3 · Add the write gate`,
and its repository when the plan spans several. The diagram and the `Depends on` lines never disagree; the lines are
corrected first and the diagram redrawn.

One diagram, because two pictures of one order drift. Vertical, because a long chain stays readable in a wiki page.
Short summaries, because the detail lives in the step.

## Degree of Parallelism

The page states a degree of parallelism, default `3`: the most steps that run at once. Whoever starts an execution may
raise or lower it, and records the value used. It never overrides one writer per repository, a worktree ceiling the
adopter records, or the host admission limit of
[Resource-Aware Development](../../../development/workflow/resource-aware-development.md).

## Worktrees

Each step names its worktree or checkout. When a plan uses several worktrees, the page also lists them in one table by
wave, with the wave, step id, worktree name, and repository, so parallel work is visible and easy to find. A plan using
one checkout needs no table.

A worktree lives where [Integration Path](../../../development/workflow/integration-path.md) puts it, and a PP's
worktree and branch names use its lowercase id.

## Enforcement

Unenforced by tooling, by decision: no check in this catalog reads a wiki. Plan review compares the diagram with the
`Depends on` lines.
