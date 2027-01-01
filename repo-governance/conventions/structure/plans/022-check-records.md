---
description: >-
  Keeps every record of a check of a plan in that check's working ledger and off every plan page, and says where each
  reader of a verdict or an audited revision finds it.
when_to_use: >-
  Use when writing or changing any page of a plan, when recording or reading a plan gate or execution check verdict, or
  when auditing a plan page for check records.
---

# Check Records

[Back to Project Plan Convention](../plans.md)

## The Rule

A plan does not record its own checking. No page of a plan holds a "Quality gate" section or any list of its audits or
gate runs: no verdicts, no counts of findings, no cycle counts, no page revisions, no commit SHA of a check, no
"unaudited repair" or "changed after run N" note. These are working records of the check and stay in the gate's ledger
(`local-tmp/quality/plan/` or the catalog's equivalent), which already holds them. A plan page says what is to be built
and how far the work has got.

The history helps nobody who reads or executes the plan, and it buries what the page is for. The rule is required and
has no exception; [Plans It Binds](#plans-it-binds) says when an earlier plan is cleaned.

## Scope

The checks of a plan are the [Plan Quality Gate](../../../workflows/quality/plan-quality-gate.md) and the
[Execution Check](../../../workflows/plan/plan-execution-check.md). The rule covers every page of a PP, the single page
of a [Bug-Fix Plan](019-bug-fix-plan.md), and a local plan file, whose Notes hold no gate verdict.

A record of the work is not a record of a check of the plan, and it stays on the page: a checkpoint's result and proof,
the events of the [Execution Record](010-authorization-and-execution-record.md#the-execution-record), which log the
gates the work ran and never a check of the plan, Learnings, and the `Status:` line. The status line is all a page shows
of the Execution Check.

## Plans It Binds

The rule binds every plan written from 2026-12-30 on. An earlier plan that is finished, at `Status: Done`, stays as it
is. An earlier plan that is still running is cleaned when its page is next edited: that edit removes every check record
the page holds. An earlier plan still at `Status: Ready` is cleaned the same way.

## Where Each Record Stays

| Record                                                              | Stays in                                 |
| ------------------------------------------------------------------- | ---------------------------------------- |
| a gate run's verdict, findings, counts, and cycles                  | that run's ledger file, one file per run |
| the commit the gate read and the page revisions it left             | the same ledger's verdict block          |
| an open non-blocking finding left before execution, with its reason | the same ledger, beside the verdict      |
| the Execution Check's terminal verdict                              | the execution run's working ledger       |

The gate's ledger path is in [Plan Quality Gate](../../../workflows/quality/plan-quality-gate.md#ledger), and
[Revisions](012-revisions.md#revision-in-the-gate-verdict) fixes how a verdict is bound to a commit and to page
revisions. A check also returns its verdict to its caller, which reports it and writes it on no page.

## Reading a Record

Whoever needs a verdict or an audited revision reads it from the ledger, never from a page. A ledger is uncommitted
scratch, so a run on another machine, or in a cleaned checkout, has none at hand.

| Reader                      | Reads                                  | With no ledger at hand                     |
| --------------------------- | -------------------------------------- | ------------------------------------------ |
| execution, for its baseline | the latest gate ledger's verdict block | uses the revision read at its first start  |
| Plan Propagation            | the frozen ledger it was handed        | does not run without it                    |
| a Bug-Fix Plan's run        | the latest gate ledger's verdict       | does not execute until the gate runs again |
| closing a PP                | the execution run's working ledger     | runs the Execution Check again             |

Execution that starts with no ledger at hand tells its caller that its baseline is a revision no gate verdict names.
Plan Propagation confirms from its ledger that the plan is the one audited. A Bug-Fix Plan with no verdict at hand has
none to run on. Closing reads the Execution Check's verdict before it sets `Status: Done`.

## Followed and Violated

- **Followed:** the main page holds its `Status:` line, takeaway, overview, the line pointing to any open question on
  the TRD, links to its child pages, an asset of the design where the plan creates or materially changes a user
  interface, and Learnings, and the ledger file holds every run.
- **Also followed:** a plan finished before 2026-12-30 keeps the "Quality gate" section it had.
- **Violated:** the main page lists "run 4: FAIL, 2 cycles, revisions main 16 ...".
- **Also violated:** an edit to a running plan's page leaves that page's check records in place.

## Enforcement

Unenforced by decision: no check in this catalog reads a wiki. A page that holds a check record is a finding for the
[plan quality gate](../../../workflows/quality/plan-quality-gate.md#cycle), rated `HIGH`. Its checker asks whether any
page of the plan, or the Notes of a local file, records a check of the plan, and reports each such record, naming the
page. It reports none on an earlier plan that is finished.
