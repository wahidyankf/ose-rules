---
name: plan-validating-quality
description: >-
  Guides judging whether a plan draft is complete, clear, and executable, beyond the presence of its parts.
when_to_use: >-
  Use when auditing a plan draft before execution, or when extending the methodology a plan checker follows.
compatibility: Requires read access to the repositories the plan will touch.
---

# Validating Plan Quality

Checking that every required part exists is the easy half. This is about the rest: whether a complete plan is actually a
good one.

## Executable by Someone Who Was Not There

The single most useful question about a draft: could a competent person who missed every conversation execute this?

Read the Delivery page as that person. Where do you have to guess? Which path is named only by description? Which
command is implied rather than written? Each guess is a defect, and each one will be resolved differently by whoever
hits it.

## Deterministic and Executable Checkpoints

Two delivery rules in [Delivery Contract](../../../repo-governance/conventions/structure/plans/004-delivery-contract.md)
are checked checkpoint by checkpoint, and a breach of either is rated `HIGH`:

- **Deterministic proof.** Ask what command, run by anyone, would pass or fail the checkpoint. "Holds on read", "looks
  right", and "satisfy review" name no such command.
- **Execution-tier executable.** Ask whether an `execution`-tier agent could pass the checkpoint from the plan's own
  pages. A step that needs a conversation, another repository's unstated context, or a policy choice fails.

## Focused Test-First Proof

Validate checkpoint selections, executed identities/counts, affected-boundary refactor checks, and separate full
phase/pre-pull-request regression against
[Focused Runs and Regression Gates](../../../repo-governance/development/quality/testing/test-driven-development/001-cycle-and-evidence.md#focused-runs-and-regression-gates).
A whole-suite run per increment, invalid execution proof, or missing mandatory boundary gate is `HIGH`.

## Testable Acceptance Criteria

For each criterion, ask what it would look like if false. A criterion with no failing case cannot be verified, and it
will be marked complete because there is nothing to check.

Then ask the harder question: do the criteria together actually cover the goal in the BRD? A plan can have twelve
perfectly testable criteria and still not deliver what it was for.

## Each Page Answers Its Own Question

The common failure is a document that answers someone else's. A BRD that describes the solution has skipped the argument
for doing it at all. A PRD full of tasks has stopped stating outcomes. A TRD that re-argues whether the work is
worthwhile is defending a decision that was already made. A TRD or PRD that holds the interface design, or a UI Design
page that says how it is built, has put one page's answer on another.

Read each page alone. If it only makes sense alongside another, one of them is doing the other's job.

## Complete Design and Stated TRD Parts

Judge the plan whole, not piece by piece. Ask whether the UI Design page is complete: every screen the plan creates or
changes, named by an acceptance criterion or by File Impact, has a row in its routes, states, and viewports table; every
row has its high-fidelity design at each listed viewport, with the main state and each layout-changing state; and every
acceptance criterion that names a screen is in at least one journey diagram. A missing row, screen design, or journey is
blocking, rated `HIGH`.

Then compare the plan's result with its TRD. A schema with its columns, keys, constraints, and diagram, an interface the
plan adds, renames, removes, or changes (API, channel, event, agent tool, command, flag), a state machine whose states
and transitions the TRD does not state, a state machine of more than two states with no `stateDiagram-v2`, or the
failure behaviour of a link, process, or machine that the result has and the TRD does not state is blocking too, rated
`HIGH`, per [TRD Contents](../../../repo-governance/conventions/structure/plans/020-trd-contents.md). A plan that
carries alternative designs, a comparison of them, or a low-fidelity drawing is a finding. Existing plans are judged as
[Plan UI Design](../../../repo-governance/conventions/structure/plan-ui-design.md) says: their placement and
completeness wait until their PRD, design, or Delivery content next changes, and a finished plan stays as it is.

## No Check Records on a Page

Read every page, the main page first, for a record of a check of the plan: a "Quality gate" section, a list of gate
runs, a verdict, a count of findings or cycles, an audited page revision, or a check's commit SHA. Each is a `HIGH`
finding naming the page, per [Check Records](../../../repo-governance/conventions/structure/plans/022-check-records.md).
A checkpoint's result and the Execution Record record the work, not a check of the plan, and are not findings. A record
on an earlier plan that is finished is not a finding either, per
[Plans It Binds](../../../repo-governance/conventions/structure/plans/022-check-records.md#plans-it-binds).

## Granularity

Checkpoints should be small enough that failing one is informative. Two symptoms of one that is too large: it cannot be
verified without doing the next, and finishing it would take longer than a session. A step with many checkpoints is
usually two steps.

## Dependencies and Declared Parallelism

A `Depends-on` naming a PP that does not exist, or one already `Done` where an open plan was meant, is a finding naming
the declaration. Steps the execution DAG leaves free to run together while sharing a write (an output file, a branch, or
an ordering constraint) are `HIGH`: the diagram promises concurrency the resources forbid.

## What This Skill Deliberately Does Not Judge

Whether the work is worth doing. That was settled by the owner's request and by the pre-write gate, and reopening it
inside a quality gate makes the gate unbounded.

## Findings Must Be Actionable

Every finding names the page, the location, what is wrong, and what would resolve it. A finding the author cannot act on
except by guessing is worse than no finding, because it consumes a repair cycle.

Separate blocking from non-blocking honestly. Treating every finding as blocking teaches people to argue with findings
rather than fix them.
