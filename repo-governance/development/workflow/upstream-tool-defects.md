---
description: >-
  Handles a misbehaving pinned upstream tool: watch every use, search the recorded defects, record it on the tool
  project's Defects page and continue, and fix through a bug-fix plan only a blocking defect with no workaround.
when_to_use: >-
  Use when a pinned command-line tool, library, or service the repository consumes behaves unexpectedly, or when
  recording which consumed tools this standard covers.
---

# Upstream Tool Defects

A maturing pinned tool fails in ways its tests have not met, often seen first by a consumer; a defect silently worked
around costs the next consumer the same again. This standard turns each sighting into a record in the owner's wiki, and
a blocking one into a fix.

## Scope

It covers tools the repository consumes as pinned releases from an upstream it can contribute to; the adopter records
which tools and which repository owns each. A tool the repository cannot change is reported through its project's own
channel per [Bug Reports](../../conventions/writing/bug-reports.md); the plan steps below do not apply.

## Watch While Using

Every use is a check. A defect contradicts the tool's documentation, its own output, or its stated contract: a wrong
exit status, a misleading message, a crash, a silent no-op, a documented option that does nothing. A peculiarity — not
wrong, but surprising to a careful user — counts too, since the next user is surprised the same way; its fix may be
documentation.

## On a Sighting

1. **Reproduce** on the pinned version, then on the owner's latest trunk. A defect already fixed there needs a repin,
   not a record.
2. **Search for duplicates first:** the child pages of the Defects page in the tool's wiki project, then the owning
   repository's open issues and pull requests and the owner project's Project Plans, per Bug Reports.
3. **When a match exists, wait for it.** Link it from the current work, add what it lacks, and continue on a workaround.
   Repin once it lands, releasing it first per step 5 if no release carries it. Where the defect blocks the work in hand
   with no workaround, a match already in repair keeps that work waiting on the link, and a match nobody is repairing, a
   `Ready` PP included, becomes a bug-fix plan per step 5 that links it. That bug-fix plan is the one plan that runs for
   the repair. Leave a matched `Ready` PP's id, status, and pages unchanged and name it to the owner. The standing
   request does not cover it: it runs only on a separate request, and then only on its own latest `PASS` or
   `PASS_WITH_FINDINGS` gate verdict.
4. **When the defect has a workaround or does not block the work in hand, record it and continue.** Add one child page
   under the Defects page, titled with a short name of the defect, holding the report, the duplicate check, and the
   references, with no credential or private value. File no forge issue and write no Project Plan. Tell the owner, then
   resume on the workaround.
5. **Only when the defect blocks the work in hand and no workaround exists, fix it.** Write a
   [bug-fix plan](../../conventions/structure/plans/019-bug-fix-plan.md) in the owner project's plan section,
   researching cause and solution and citing every source. Read it back, run the
   [Plan Quality Gate](../../workflows/quality/plan-quality-gate.md) on it, and execute it only as
   [Gate Before Execution](../../conventions/structure/plans/019-bug-fix-plan.md#gate-before-execution) allows, through
   the owner's delivery, regression test first. Once that test and the owner's full release gate pass on the exact
   revision, release through the owner's [Release Cut](../../workflows/maintenance/release-cut.md) without a further
   prompt, skipping no step, and repin every consumer.

An adopter with no wiki records each defect in a local file instead, searches it the same way, and holds a bug-fix plan
in the [local plan file form](../../conventions/structure/plans/019-bug-fix-plan.md#local-plan-file-form), gated the
same way.

A workaround is any route to the current work's outcome that does not edit the tool or its pin: another option or
command, a documented manual step, or a reliably succeeding retry. Record it beside the link or plan for the next
consumer.

A security defect skips every public step, going through the owner's private security channel.

## Relationship to Root Cause Orientation

This applies [Root Cause Orientation](../../principles/root-cause-orientation.md)'s "fix it at its cause" across a
repository boundary, and its "report it to its owner" to a defect that does not block. The cause, and so the fix, lives
in the owner; the consumer never carries a local patch or vendored copy. The work that found it continues on a
workaround rather than absorbing the fix, staying reviewable.

## Adopter Decision

Record the tools covered, each one's owning repository and wiki project, that repository's delivery route, and, without
a wiki, where local defect files live. Adopting this standard is the one standing request, and
[Authorization and Execution Record](../../conventions/structure/plans/010-authorization-and-execution-record.md) states
what it covers. [Release Cut](../../workflows/maintenance/release-cut.md#entry) states the release of a covered tool's
merged fix.
