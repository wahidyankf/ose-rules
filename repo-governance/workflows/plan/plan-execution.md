---
name: plan-execution
description: >-
  Executes a Project Plan from its Delivery page, or a local plan file, in dependency order, checkpoint by checkpoint
  with proof, up to the concurrency width, one writer per worktree.
when_to_use: >-
  Use when a Project Plan is Ready or In progress with a complete Delivery page, or when a local plan file is to be
  executed.
---

# Execution

## Entry

Input: `plan` (`string`, required), a PP id or a local plan file `local-tmp/plan-<slug>.md`; `parallelism` (`number`,
optional, default `5`): the highest width the run may reach, never above five, with N adapting below it per
[Concurrency](../../development/agents/subagent-orchestration/001-concurrency.md). No plan file is written in any
tracked path.

A PP is `Status: Ready`, moved to `In progress` by one status-line update before the first step, or already
`In progress`. Every PP on its `Depends-on` line is `Done`, or runs earlier in the same scheduled pass, per
[Between Plans](../../conventions/structure/plans/014-dependency-graph-and-recovery.md#between-plans); otherwise the run
stops at the unmet one. Its gate verdict is advisory and execution never runs the gate, except that a
[Bug-Fix Plan](../../conventions/structure/plans/019-bug-fix-plan.md#gate-before-execution), or a PP one links as a
[match](../../development/workflow/upstream-tool-defects.md#on-a-sighting), runs only when its latest verdict is `PASS`
or `PASS_WITH_FINDINGS` and no material change has voided it, read as
[Check Records](../../conventions/structure/plans/022-check-records.md#reading-a-record) says. A local plan has no
status; it runs once its file is complete, and a local Bug-Fix Plan also needs that verdict.

Page revisions are checked per [Revisions](../../conventions/structure/plans/012-revisions.md). Before worktree work,
prove from the lease, branches, and open pull requests that no other run holds the plan.

## Sequence

1. **Read the plan before the steps:** the Delivery page's rules and DAG, or the local file's Goal, Entry criteria,
   Invariants, and Exit criteria. The PRD, the TRD, and any UI Design page hold the content.
2. **Confirm each step's checkout,** synced per [Integration Path](../../development/workflow/integration-path.md), and
   prove the access it needs per
   [Access](../../conventions/structure/plans/010-authorization-and-execution-record.md#access-before-execution);
   missing access stops the run.
3. **Mirror the unticked checkpoints.** Each start or resume builds one task per unticked checkpoint, in order, per
   [Task Tracking](../../development/agents/task-tracking.md).
4. **Run ready steps concurrently up to the width N.** A step is ready when its entry criteria hold, including its
   `Depends on` steps being done. Any dependency-respecting order is allowed, breadth-first or depth-first, per
   [Concurrency](../../development/agents/subagent-orchestration/001-concurrency.md). Pass its checkpoints in order,
   proving each; verify its invariants; check its exit criteria. Behaviour changes record the failing test first, per
   [Phase Boundaries](../../conventions/structure/plans/011-phase-boundaries-and-delivery-choices.md). Code and
   declarative-configuration work goes to the fitting `swe-*` agent, per
   [SWE Delegation](../../development/agents/swe-delegation.md).
5. **Keep writers apart:** never two writers in one worktree, and never two writers on one PP at once. A dispatched
   agent returns its results, and the run's executor alone writes the plan, unless a brief makes that agent the only
   writer. Every compute node runs under
   [Resource-Aware Development](../../development/workflow/resource-aware-development.md); a deferred guard queues,
   never bypassed.
6. **Record each checkpoint as it passes:** tick it with its result and proof, one checkpoint per write, then read it
   back. For a PP, write the Delivery page; for a local plan, save the file. No batch ticks.
7. **Show the status.** For a Project Plan, every progress write also updates the Execution DAG's step states, per
   [Execution DAG Status](plan-execution/001-execution-dag-status.md).
8. **Route discoveries** to the main page's Learnings, or the local file's Notes, as they arise.
9. **Land each step's delivery unit** by the Integration Path, keeping its one rollback. Once it lands, its worktree and
   branches are removed, per
   [Concurrency](../../development/agents/subagent-orchestration/001-concurrency.md#worktrees-and-branches). Fix every
   failure, pre-existing included. Meet every adopted standard and plan requirement covering what a step touches,
   refactoring as far as that takes; never write in a departure or deferral to avoid that work, per
   [Standards Bind in Full](../../principles/standards-bind-in-full.md). A change to the plan's order or criteria is
   written on the page and in its Execution Record first. A step that changes an API or a command-line command or flag
   updates the TRD's list in the same change, per
   [Technical Shape](../../conventions/structure/plans/003-technical-shape-and-companions.md#what-the-trd-states).
10. **PP only: run the [Execution Check](plan-execution-check.md)** once every substantive checkpoint is terminal. Only
    its verdict permits `Status: Done`; it is kept in the run's working ledger and written on no plan page. A local plan
    has none; its exit criteria close it.
11. **Close** per [Knowledge Capture](../../conventions/structure/plans/008-knowledge-capture-and-archival.md), then run
    [Dev Artifact Clean-Up](../maintenance/dev-artifact-clean-up.md) and record its proof. Keep the worktrees and
    branches of units that did not land until it verifies.

## Stop and Resume

The run stops for the owner only in the cases
[Executor Authority](../../development/agents/planning-capabilities/004-executor-authority.md) lists. Security
conventions, leak review, waiting periods, and branch protection are never loosened to avoid a stop. A failing step is
otherwise retried within its rollback. On resume, read the page or file top to bottom: ticked checkpoints are done,
unticked ones become tasks, and a stale task list is rebuilt.

## Goal and Termination

`pass` is the only success: every checkpoint terminal, invariants held, exit criteria passing, work landed, cleanup
verified, and for a PP a permitting Execution Check. `partial`: open work stays with its blockers. `fail`: a technical
error blocks.

## Status Cadence

Send a user-visible five-line heartbeat every **20 minutes**: progress, steps left, blockers, decisions, next step. A
queued node is reported, never a stop. At each heartbeat, clear owned subagents and processes of stuck work.

## Pause Safety

Execution may pause anytime. Record each step's checkout, last gate, and next checkpoint in the page or file, and keep
the paused step's worktree.
