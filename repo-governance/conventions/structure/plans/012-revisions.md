---
description: >-
  Defines the revision protocol every writer of a Project Plan follows: each writer records its own writes, checks the
  page revision before each write, runs one writer per PP at a time, and records page revisions in the gate ledger's
  verdict block.
when_to_use: >-
  Use before a gate cycle, an execution start or resume, or any write to a PP, and when recording a gate verdict.
---

# Revisions

[Back to Project Plan Convention](../plans.md)

A wiki page has no commit history a run can pin, so its revision number does that job. Each page of a PP has its own
revision, and wherever this module says a PP's revision it means the revision of each page the writer touches.

## Terms

- **Working ledger**: the uncommitted record of one gate run or one execution run, in the scratch location.
- **Recorded revision**: the last revision a writer entered in its working ledger: its baseline first, then the revision
  each of its own writes returned.

## One Writer at a Time

Two writers of the same PP are never active at the same time. Work on other PPs may overlap. Every writer enters in its
working ledger the revision each of its writes returns.

## Baseline

- A gate's first cycle uses the revision its caller froze before it.
- Execution uses the revision in the latest quality-gate verdict, read from the gate's ledger per
  [Check Records](022-check-records.md#reading-a-record); with no verdict, or no ledger at hand, the revision read at
  the first start, and it tells its caller that no gate verdict names that revision.
- An Execution Check uses the revision its caller froze at the check's start.
- A resume uses the recorded revision in its working ledger. With no ledger, it asks the owner once whether to trust the
  current revision, and records the answer.

## Check Before Each Write

Before each write, at the start of each gate cycle, and at each execution resume, the writer reads the page revision and
compares it with its recorded revision.

- **Equal:** no one else edited the page. It continues, and passes that revision to the wiki tool where the tool refuses
  a stale write.
- **Different, or a write refused as stale:** someone else edited the page. A gate ends `BLOCKED` with cause
  `input-changed`. The executor of a run stops and asks the owner whether to continue: this rule reserves that decision
  to the owner, a case [Executor Authority](../../../development/agents/planning-capabilities/004-executor-authority.md)
  lists. Every other writer stops, reads the page again, and reports the difference; it never forces the write.

## Revision in the Gate Verdict

The verdict block that closes a gate's working ledger lists the revision the gate left on each page, such as
`main 7, BRD 3, PRD 4, TRD 5, Delivery 6`, with the commit SHA of each repository the gate read and the date. A plan
with a UI Design page lists it between the PRD and the TRD. When the last repair was not audited again, the block says
`unaudited repair`. This binds the verdict to what was judged. None of it is written on a plan page, per
[Check Records](022-check-records.md).

## Enforcement

Unenforced by decision: no check in this catalog reads a wiki. A run that wrote without a recorded revision, or two runs
writing one PP at once, is a finding for any review.
