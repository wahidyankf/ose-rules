---
description: >-
  Requires one vertical execution diagram of every step with short summaries, a worktree named for each step, and the
  concurrency and worktree limits that govern the run.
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

## Concurrency Width

The page states no fixed number of concurrent steps. The executing session runs ready steps at the width N that
[Concurrency](../../../development/agents/subagent-orchestration/001-concurrency.md) sets, within the session limits
stated there. Whoever starts an execution records the highest width the run used, and a caller may lower that ceiling
for one run, never raise it. The width never overrides dependency edges, resource admission under
[Resource-Aware Development](../../../development/workflow/resource-aware-development.md), the serialized protected
operations (merges to main, infrastructure apply and deploys, shared outputs, and transactional work), or one writer per
worktree.

## Worktrees

Each step names its worktree or checkout. When a plan uses several worktrees, the page also lists them in one table by
wave, with the wave, step id, worktree name, and repository, so parallel work is visible and easy to find. A plan using
one checkout needs no table.

The executing session keeps its worktrees and branches within the session limit in
[Concurrency](../../../development/agents/subagent-orchestration/001-concurrency.md#worktrees-and-branches), with one
writer per worktree. It removes each worktree once its step's unit has landed. More than one worktree per repository is
allowed.

A worktree lives where [Integration Path](../../../development/workflow/integration-path.md) puts it, and a PP's
worktree and branch names use its lowercase id.

## Enforcement

Unenforced by tooling, by decision: no check in this catalog reads a wiki. Plan review compares the diagram with the
`Depends on` lines. The width and the worktree limit are unenforced by decision; review checks them against the run
record.
