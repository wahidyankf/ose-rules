---
description: >-
  States that an adopted standard or plan requirement binds in full: work that touches what it covers meets it in that
  work, refactoring as far as needed, and a departure the standard does not define needs the owner's decision.
when_to_use: >-
  Use before changing code, configuration, or layout that a standard or plan covers, and before proposing, recording, or
  accepting a departure, exception, waiver, or deferral.
---

# Standards Bind in Full

An adopted standard and a plan requirement are met, not negotiated. Work that touches what one covers meets it in that
work.

## What It Requires

- A unit of work that touches code, configuration, or layout covered by an adopted standard or a requirement of its plan
  **must** meet it in that unit of work, refactoring as far as that takes. The refactoring is part of the work, never an
  adjacent improvement, a learning, or a follow-up.
- A person or agent **must not** propose or record a departure, exception, waiver, or deferral to avoid that work. Cost,
  size, and schedule are not grounds.
- An exception the standard itself defines applies on its own terms. Any other departure **must** have the owner's
  explicit decision. An agent, a reviewer, or a plan's author cannot decide it for the owner, and silence is not a
  decision.
- Work that cannot meet a standard or requirement is reported as unfinished, with its blocker, never as done with a
  departure.

A change that no covering standard or requirement asks for is still scoped by
[Minimal Sufficiency](minimal-sufficiency.md).

## Why

A standard that gives way whenever meeting it is inconvenient describes the easy cases and binds nothing. Each departure
is reasonable alone, and together they leave code that no standard predicts.

## Where It Is Already Load-Bearing

| Applied in                                                                                | As                                                 |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------- |
| [What Minimality Never Removes](minimal-sufficiency/002-what-minimality-never-removes.md) | a required rule is part of the work, not an extra  |
| [Root Cause Orientation](root-cause-orientation.md)                                       | adding an exception for one input is not a fix     |
| [Lint Strictness](../development/quality/checks/lint-strictness.md)                       | a gate turns on only once its backlog is clean     |
| [Plan Execution](../workflows/plan/plan-execution.md)                                     | a failure that predates the work is still repaired |

## How It Is Observed

- **Followed:** at hand-off, what the work touched meets every covering standard and plan requirement, or each departure
  names the standard's own exception or quotes the owner's decision.
- **Violated:** touched code, configuration, or layout lands breaking one; or a waiver, deviation row, deferral,
  follow-up, or offered option rests on the effort of meeting it.

## Enforcement

Unenforced by decision: whether a departure was proposed to avoid work is a judgement no mechanical check settles.
Review carries it, through [SWE Reviewer](../../agents/swe-reviewer.md), [Plan Checker](../../agents/plan-checker.md),
and [Plan Execution Checker](../../agents/plan-execution-checker.md).
