---
description: >-
  Defines the bug-fix plan: one wiki page carrying a defect's report, duplicate check, root cause, referenced solution,
  delivery, and learnings, what makes each section useful, and which plan rules it is exempt from.
when_to_use: >-
  Use when fixing a defect through a plan in the project that owns the defective code, or when reviewing, executing, or
  closing such a plan.
---

# Bug-Fix Plan

[Back to Project Plan Convention](../plans.md)

A bug-fix plan is the compressed formal plan for one defect. The defect already answers why the work is worth doing and
what the result must do, so separate business and product pages would restate the report; a cold executor still needs
the evidence, the cause, and the change.

It is reserved for a defect that blocks the work in hand with no workaround. Any other defect is recorded and waits, per
[Upstream Tool Defects](../../../development/workflow/upstream-tool-defects.md) where that standard is adopted.

## Shape

One PP page, starting at `Status: In progress`, with these sections in this order. An adopter with no wiki holds the
same sections in a local plan file.

| Section         | Contains                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------- |
| Bug Report      | every field [Bug Reports](../../writing/bug-reports.md) requires, the version and commit included |
| Duplicate Check | each search of defect records, open issues, pull requests, and PPs, with query and result         |
| Root Cause      | the mechanism that produces the symptom, with evidence a reviewer can check                       |
| Solution        | the change, why it removes the cause, and every reference consulted, cited by URL                 |
| Delivery        | `## Execution Record`, then checkpoints: failing regression test, fix, verification, release      |
| Learnings       | what executing it taught, routed before closing                                                   |

Its phases and steps state entry criteria, invariants, and exit criteria, as the full shape does. Its title's outcome
starts with `Fix` and names the symptom, not the suspected cause: `Fix gate skips renamed files`.

## What Makes Each Section Useful

**Root Cause** separates symptom from mechanism, naming where the behaviour comes from (a file and line, a commit, a
condition) and showing why: a minimal reproduction, a trace, or the failing assertion. "The parser is buggy" is a
symptom restated; "an empty path reaches the matcher at this line and matches nothing" is a cause. A cause that is still
a hypothesis says so and states the test that would confirm it.

**Solution** says why the change removes the cause rather than the symptom, and which conditions it covers beyond the
reported one. Research before choosing: the tool's own documentation, the specification or upstream behaviour it
implements, and prior reports of the same failure, searching the web as well as the repository. Cite each with its URL,
primary sources first.

**Delivery** starts with a regression test that fails for the reported reason, so the fix is proven rather than
asserted. Each checkpoint names its proof, per the [Delivery Contract](004-delivery-contract.md).

## What It Is Exempt From

- **[Required Documents](002-required-documents.md):** its sections take the roles of the main page and child pages.
- **[Status](006-identifier-and-status.md#status):** it starts `In progress`, never `Ready`.
- **The decision gates in [Workflows and Skills](005-workflows-and-skills.md):** a defect has one correct behaviour,
  leaving nothing to interview about.
- **[Authorization](010-authorization-and-execution-record.md):** it needs no separate request when written under an
  adopter's recorded Upstream Tool Defects standard. That standing request also directs its quality gate, execution, and
  release: once the page exists, run the gate on it, execute only as [Gate Before Execution](#gate-before-execution)
  allows, and release the fix once its tests pass, without a further prompt.

Every other plan rule holds: identifier, one status, no time estimates, the execution record, knowledge capture, and
closing.

## Gate Before Execution

Run the [Plan Quality Gate](../../../workflows/quality/plan-quality-gate.md) once the plan is written, and execute it
only on a `PASS` or `PASS_WITH_FINDINGS` verdict. Resolve each non-blocking finding where it makes sense, and otherwise
record why not. A `FAIL` or `BLOCKED` verdict never executes: that safety step cannot be met, so the run records the
verdict, reports it, and stops.

## When It Stops Being One

A fix that needs a design decision, changes an interface its consumers rely on, or needs more than one delivery unit is
not a bug-fix plan. Expand it to the main page and four child pages in place, keeping its id, and run the decision gates
before continuing.

## Creating the Plan First

The PP exists in the owning project's "Project Plan" section before any fix lands. A parallel finder's duplicate check
then sees it, and the fix follows in its own change.
