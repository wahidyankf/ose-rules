---
name: plan-planning
description: >-
  Authors a complete Project Plan from the owner's request, as wiki pages, bounded by two sequential decision gates.
when_to_use: >-
  Use when the owner asks for a Project Plan, after the material choices surface but before any page exists.
---

# Planning

## Entry

The owner asks for a Project Plan (PP), per
[Authorization and Execution Record](../../conventions/structure/plans/010-authorization-and-execution-record.md).
Without that request, work that must be resumable gets a local plan file, per
[Planning Tiers](../../conventions/structure/plans/001-planning-tiers-and-local-plans.md), and this workflow does not
run.

Inputs: `request` (`string`, required), the change; `target-status` (`enum`: `Ready`, `In progress`; optional, default
the adopter's recorded status), which a calling workflow may pass.

## Sequence

1. **Inspect before asking.** Read the repository (instructions, current state, and the surfaces the work touches), so
   the first gate presents real choices, not questions the repository already answers.
2. **Run the pre-write gate.** Every material branch is resolved here, and **no plan page is authored until it
   completes**. The gate also confirms the outcome title and owning project, the target status unless a caller passed
   it, the delivery target per
   [Delivery Seams and Ownership](../../development/agents/planning-capabilities/005-delivery-seams-and-ownership.md),
   whether the change alters a repository rule, which adds [Rules Propagation](../quality/rules-propagation.md)
   checkpoints to the step changing it; whether it changes what a document describes, which adds a
   [Docs Propagation](../quality/docs-propagation.md) checkpoint; and whether any claim needs outside verification.
3. **Verify unstable facts before authoring.** Check each flagged claim, such as a library version or third-party
   behaviour, against an authoritative source, and cite it. A finding that changes an answer reopens that branch of the
   pre-write gate.
4. **Author the main page and child pages.** The main page, BRD, PRD, UI Design where the plan creates or materially
   changes a user interface, TRD with any supporting pages, and Delivery, per the
   [Project Plan Convention](../../conventions/structure/plans.md), numbered per
   [Identifier and Status](../../conventions/structure/plans/006-identifier-and-status.md), in the owning project's
   "Project Plan" section, as its first child per [Page Order](../../conventions/structure/plans.md#page-order). A
   [Bug-Fix Plan](../../conventions/structure/plans/019-bug-fix-plan.md) is not planned through this workflow. No plan
   file is written in any repository.
5. **Write the Delivery page last.** It depends on every other page, and it carries the execution DAG, per
   [Execution Graph and Worktrees](../../conventions/structure/plans/015-execution-graph-and-worktrees.md).
6. **Check structure before judgement.** Read the PP back, confirm its status line and every part the convention
   requires, and fix what is missing, so later gates weigh substance.
7. **Run the post-write gate,** a separate gate on the complete draft resolving what became visible only once the plan
   existed. See [Decision Gates](../../development/agents/planning-capabilities/003-decision-gates.md).
8. **Run the [Quality Gate](../quality/plan-quality-gate.md)** and report its verdict, which stays in the gate's ledger
   and is written on no plan page, per [Check Records](../../conventions/structure/plans/022-check-records.md).
9. **Confirm the PP reads back** at its target status, then release any checkout used while writing it per
   [Dev Artifact Clean-Up](../maintenance/dev-artifact-clean-up.md).

## Exit

The pages exist, both gates have completed, their decisions are applied in the pages, and the quality gate has returned
a terminal verdict.

Output: `plan` (`string`, the PP id). Partial outcome: a post-write decision nobody can resolve leaves the PP at
`Status: Ready`, its open question on the TRD rather than guessed past.

## Adopter Decision: Default Target Status

| Option        | The finished plan                                                   | Trade-off                                                 |
| ------------- | ------------------------------------------------------------------- | --------------------------------------------------------- |
| `Ready`       | waits until someone schedules it                                    | nothing looks active before it is chosen; one more move   |
| `In progress` | is active at once, for work that executes as soon as its gate holds | no scheduling step; unscheduled work can crowd active PPs |

Record the default. Neither status executes the plan: execution is [Execution](plan-execution.md)'s.

## Gate Ordering Is Not Negotiable

Before authoring, open questions concern approach, scope, and constraint; after a draft, what it revealed: an unexpected
dependency, a misplaced seam. Running one gate instead of two asks the second set before the information to answer it
exists.
