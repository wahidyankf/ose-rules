---
name: plan-creating-project-plans
description: >-
  Guides authoring the pages of a Project Plan so each answers its own question and the checkpoints are genuinely
  executable.
when_to_use: >-
  Use when writing a Project Plan the owner asked for, after the pre-write decision gate, where the plan has one, has
  resolved the material branches.
compatibility: Requires read access to every repository the plan will touch, and write access to the plan wiki.
---

# Creating Project Plans

The structural rules (the main page, its child pages, numbered supporting pages, and the delivery shape) belong to the
[Project Plan Convention](../../../repo-governance/conventions/structure/plans.md). This is about writing ones worth
executing. A bug-fix plan is one page whose sections take these roles; the convention's Bug-Fix Plan module says what
makes each useful.

Write one only when the owner asks. Smaller work runs in plan mode or a local plan file, per
[Planning Tiers](../../../repo-governance/conventions/structure/plans/001-planning-tiers-and-local-plans.md), and you do
not suggest a plan.

## Each Page Answers Its Own Question

Each page answers one question, and a page that answers another's is the commonest defect.

The rest of this section is in
[Each Page Answers Its Own Question](references/document-questions.md#each-page-answers-its-own-question); read it in
full before acting.

## Write the Delivery Page Last

It depends on everything else. Written first, it becomes a checklist for a plan that does not exist yet, and the rest of
the plan is then reverse-engineered to justify it.

## Order Steps by Dependency

Sequence on the page is not dependency. Shape the work as phases, waves, and steps, give each step its `Depends on` line
and worktree, and draw the one execution DAG, per
[Execution Graph and Worktrees](../../../repo-governance/conventions/structure/plans/015-execution-graph-and-worktrees.md),
so independent steps can run concurrently. Declare inter-plan dependencies on the main page's `Depends-on` line, per
[Dependency Graph and Recovery](../../../repo-governance/conventions/structure/plans/014-dependency-graph-and-recovery.md).

## Gather the Owner's Steps

Put every owner action that can be done before the work into one sitting in the first step, and every one that needs the
finished result into one closing sitting, per
[Owner Sittings](../../../repo-governance/conventions/structure/plans/021-owner-sittings.md). List both in one table
before the phases. A check left for the end blocks only its closing checkpoint, never the step that built the thing.

## Granularity Is the Hard Part

A step holds a few checkpoints, and a checkpoint should be small enough that failing it is informative. "Implement the
validator" fails as a unit; the person resuming learns nothing about where it stopped.

Two tests:

- **Independently verifiable.** Passing it leaves something observable: a file, an output, a passing check. If not, it
  is a thought rather than a checkpoint.
- **Self-contained proof.** If proving it requires finishing the next checkpoint, the split is in the wrong place.

## Write for a Cold Executor

The reader is someone who was not present, has no memory of the discussion, and will not ask. Name paths in full, name
commands exactly, and state what the result should look like.

That reader is also, usually, you — later, having forgotten more than seems possible.

## Acceptance Criteria Must Be Falsifiable

Every criterion has its own `#### AC-NN: <title>` heading on the PRD and states a condition that could fail. "The system
is reliable" cannot fail. "Restarting mid-write leaves no partial file" can.

Criteria that cannot fail are the ones that get marked complete without anyone checking, because there is nothing to
check.

## Check Each Claim While Writing It

Every path, command, version, test name, and outside behaviour is checked as it is typed, then cited or left out, per
[Plan Anti-Hallucination](../../../repo-governance/development/quality/evidence/plan-anti-hallucination.md). Review is
too late: an invented path reads like a real one.

## A Rule Change Is Delivery Work

Compare both the intended behaviour and the file-impact tree with the repository's rules; changing what a gate,
validator, or hook accepts changes a rule. Each such change adds the
[Rules Propagation](../../../repo-governance/workflows/quality/rules-propagation.md) outcome to the delivery unit making
it, as concrete checkpoints per repository and action. One checkpoint reading "propagate the rules" can never be ticked
honestly.

A delivery unit that changes what a README, documentation page, or specification describes also carries a
[Docs Propagation](../../../repo-governance/workflows/quality/docs-propagation.md) checkpoint,
[landing](../../../repo-governance/conventions/structure/plans/009-portability.md#what-landed-means) together with that
change.

## Plans That Change a User Interface Draw One Complete Design

A plan that creates or materially changes a user interface draws one design, directly in high fidelity, with no
alternatives and no low-fidelity stage, per
[Plan UI Design](../../../repo-governance/conventions/structure/plan-ui-design.md). Inventory the components and tokens
already present, so they are reused; study how comparable products handle the task; and judge the design on the smallest
device class it must serve first, since a layout that only works wide cannot be built there. Draw every screen the plan
creates or changes, in the order the user meets them, and every user journey as a diagram. The design goes on the plan's
UI Design page, never in a section of the TRD or the PRD.

## The TRD States What the Result Has

Wherever the plan's result has one, the TRD states it, per
[TRD Contents](../../../repo-governance/conventions/structure/plans/020-trd-contents.md): a changed database schema,
table by table with its columns, keys, and constraints, beside a Mermaid `erDiagram`; each added, renamed, removed, or
changed interface (API, channel, event, agent tool, command, or flag); each state machine, with a Mermaid
`stateDiagram-v2` above two states; and, where the result has a process, a machine, or a network link, what happens when
each one fails. Give each step that changes an interface a checkpoint that updates the TRD's list in the same change, so
the page never trails the result.

## Behaviour Changes Show the Test Failing First

Steps shipping executable behaviour follow the test-first grammar recorded under
[Phase Boundaries and Delivery Choices](../../../repo-governance/conventions/structure/plans/011-phase-boundaries-and-delivery-choices.md).
Use
[Focused Runs and Regression Gates](../../../repo-governance/development/quality/testing/test-driven-development/001-cycle-and-evidence.md#focused-runs-and-regression-gates)
to name the minimal runner selection, positive executed-case evidence, and separate full phase/pre-pull-request gates.
Under the split cycle, red, green, and refactor are separate checkpoints naming test path, command, and expected result,
repeated per behaviour. Under batched delivery, group the RED and GREEN runs per batch per
[Batched Cycles](../../../repo-governance/development/quality/testing/test-driven-development/001-cycle-and-evidence/002-batched-cycles-in-planned-delivery.md).
Under either choice the checkpoint names the test before the production path, as
[Test-Driven Development](../../../repo-governance/development/quality/testing/test-driven-development.md) requires.
