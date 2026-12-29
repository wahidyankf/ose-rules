---
description: >-
  Defines terminal quality verdicts, the bounded repair budget, what an evidence record contains, where plan evidence
  lives, and when manual verification cannot be replaced by automation.
when_to_use: >-
  Use when running a plan quality gate, recording evidence, or deciding whether green automation is sufficient proof.
---

# Evidence and Quality

[Back to Project Plan Convention](../plans.md)

## Terminal Verdicts

A quality gate returns exactly one of four results against a frozen snapshot of the plan:

| Verdict              | Means                                                            |
| -------------------- | ---------------------------------------------------------------- |
| `PASS`               | nothing outstanding                                              |
| `PASS_WITH_FINDINGS` | findings exist, are recorded, and none of them blocks proceeding |
| `FAIL`               | at least one blocking finding remains open                       |
| `BLOCKED`            | the gate could not judge: red tooling, changed input, no tool    |

All four are terminal, and all four are advisory: the caller continues, and the verdict stays in the gate's ledger,
never on a plan page, per [Check Records](022-check-records.md). "Almost passing", "passing pending a fix", and "re-run
it and see" are not verdicts; they let work proceed on an unresolved question while appearing to have cleared a gate.

The snapshot is frozen because a gate that re-reads a changing plan is measuring a moving target and cannot say what it
verified, per [Revisions](012-revisions.md).

## Bounded Repair

A gate does not run until it goes green. It runs within the cycle ceiling the
[Quality Gate Contract](../../../development/workflow/quality-gate-contract.md) sets, and at the ceiling the outcome is
decided rather than retried.

## Evidence Records

Evidence is a record, not a claim in conversation. Each one carries:

- the exact command that was run;
- the revision it was run against, with any uncommitted paths and its commit identifier when one exists;
- when it ran;
- the result; and
- the findings, sanitized.

Sanitized means the finding is described without reproducing what made it a finding. A record that quotes a discovered
credential has published it a second time. Raw scanner output never becomes evidence.

Proof from the past that can no longer be produced is not rebuilt. A recorded observation of current behaviour replaces
it, under
[Current Behaviour Over Past Proof](../../../development/quality/evidence/current-behaviour-over-past-proof.md).

Evidence that cannot be recorded safely is summarized structurally, giving how many findings, of what class, in what
surface, and the unsafe detail stays out.

## Evidence Location

Plan evidence lives in the PP itself, inline or as an attachment, per [Evidence Files](016-evidence-files.md). A PP
never cites a scratch path as evidence: the file is untracked and a later reviewer finds nothing there. A check of the
plan is not plan evidence, and its record stays in the ledger, per [Check Records](022-check-records.md).

## Manual Verification

Some claims cannot be established by automation, and a green pipeline does not become sufficient because it is
convenient. A plan whose result has a user-facing surface routes evidence through distinct layers, records each
separately, and remains incomplete while any applicable layer is unresolved. The layers, what each proves, and what an
assertion must state are owned by the [Manual Verification](../../../development/quality/manual-verification.md)
standard.
