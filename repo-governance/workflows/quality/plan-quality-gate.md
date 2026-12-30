---
name: plan-quality-gate
description: >-
  Judges a complete Project Plan draft in at most three bounded cycles and returns one advisory verdict, kept with its
  working findings in an uncommitted ledger.
when_to_use: >-
  Use after a complete Project Plan draft and its post-write gate, or after a material change to a plan, when someone
  names this gate or a listed caller runs it. Execution requires it only for a Bug-Fix Plan.
---

# Plan Quality Gate

This gate follows the [Quality Gate Contract](../../development/workflow/quality-gate-contract.md): a read-only checker,
a frozen ledger, one separate writer, at most three cycles, and an advisory verdict. This file states only what is
specific to plans.

## Entry

The gate is manual. It starts only on an explicit request that names it, or from one of these callers:

- [Planning](../plan/plan-planning.md), after the post-write gate;
- [Parity Planning](../plan/plan-parity-planning.md), once per plan in the parity set;
- [UX Review Fix Planning](ux-review-fix-planning.md), on a PP it authors; and
- [Upstream Tool Defects](../../development/workflow/upstream-tool-defects.md), on a blocking defect's Bug-Fix Plan.

An adopting repository lists only the callers it has, chosen from this set. Creating, editing, or executing a plan never
starts it alone. Only a [Bug-Fix Plan](../../conventions/structure/plans/019-bug-fix-plan.md#gate-before-execution)
requires it before execution. A local plan file has no quality gate, unless it holds a Bug-Fix Plan.

## Inputs

| Input        | Type    | Values                                                       | Default  |
| ------------ | ------- | ------------------------------------------------------------ | -------- |
| `subject`    | string  | A PP with both decision gates, or a Bug-Fix Plan or its file | required |
| `mode`       | enum    | `lax`, `normal`, `strict`, `all`                             | `normal` |
| `max-cycles` | integer | 1, 2, or 3                                                   | 3        |

Any other `max-cycles` value, or a missing subject, refuses to start.

A local Bug-Fix Plan file is gated as it stands: its path is the subject, its content hash stands for the page revision,
and its `<slug>` stands for the PP id. Read a page or main page, here and in [Plan Propagation](plan-propagation.md), as
that file.

## Deterministic Boundary

A PP lives in a wiki, so no repository validator reads it. The tools below cover only the repository changes made beside
it; every property of the PP is judgeable.

| Property                            | Owned by                  | This catalog runs                       |
| ----------------------------------- | ------------------------- | --------------------------------------- |
| Markdown formatting and line length | the formatter and linter  | `oxfmt --check`, `markdownlint-cli2`    |
| Internal links and anchors          | the link validator        | `rhino md internal-link validate`       |
| Word budgets                        | the word-budget validator | `rhino governance word-budget validate` |
| Front matter                        | the metadata validator    | `rhino metadata validate`               |

## Cycle

Each cycle is one full audit by `plan-checker`, loading the `plan-validating-quality` skill, and one repair by
[Plan Propagation](plan-propagation.md), run by `plan-fixer`, per
[Sequence and Termination](../../development/workflow/quality-gate-contract/002-sequence-and-termination.md). Each audit
reads the PP at the revision [Revisions](../../conventions/structure/plans/012-revisions.md) fixes, and asks whether:

1. the acceptance criteria are testable, and are the right ones for the stated outcome;
2. the Delivery page is executable by someone who was not present, with phases and steps stating entry criteria,
   invariants, and exit criteria, one execution DAG matching the `Depends on` lines, and every owner action in the
   opening or the closing sitting, or kept in its step for a stated reason, and listed in the sittings table, per
   [Owner Sittings](../../conventions/structure/plans/021-owner-sittings.md); each breach of it is `MEDIUM`;
3. the technical shape matches the work, and each page answers its own question;
4. for a bug-fix plan, the root cause carries checkable evidence and the solution cites references;
5. every decision the plan relies on is applied in its pages, so an executor invents no policy;
6. every checkpoint carries a **Deterministic proof** and is **Execution-tier executable**, per
   [Delivery Contract](../../conventions/structure/plans/004-delivery-contract.md); either breach is `HIGH`;
7. the UI Design page, where the plan has one, is complete: every row of its routes, states, and viewports table has its
   high-fidelity design at each listed viewport, and every acceptance criterion that names a screen is in at least one
   journey diagram, per [Plan UI Design](../../conventions/structure/plan-ui-design.md#the-ui-design-page); a missing
   screen design or journey is a blocking finding, rated `HIGH`;
8. the TRD states, wherever the plan's result has one, the schema with its diagram, the interfaces and commands, the
   state machines, and the failure behaviour of each link, process, and machine, per
   [TRD Contents](../../conventions/structure/plans/020-trd-contents.md); each one the result has and the TRD does not
   state is a blocking finding, rated `HIGH`; and
9. no page or local file's Notes records a check of the plan, per
   [Check Records](../../conventions/structure/plans/022-check-records.md); each such record is a `HIGH` finding naming
   the page, except on a finished earlier plan.

The checker raises only essential findings: executability, correctness, or decision completeness; wording preference,
style, and speculative cases without executability impact are never findings, per
[Minimal Sufficiency](../../principles/minimal-sufficiency.md). Unenforced by decision: nitpicking has no mechanical
check.

## Termination

The contract's
[termination table](../../development/workflow/quality-gate-contract/002-sequence-and-termination.md#termination)
applies unchanged. This gate adds no row.

## Verdict

| Verdict              | The caller                                                                          |
| -------------------- | ----------------------------------------------------------------------------------- |
| `PASS`               | records the verdict and continues                                                   |
| `PASS_WITH_FINDINGS` | records the verdict and the open non-blocking rows, and continues                   |
| `FAIL`               | gives each open blocking row an owner (plan checkpoint or issue), continues         |
| `BLOCKED`            | records the cause (tooling, input-changed, or unavailable), then acts as for `FAIL` |

A [Bug-Fix Plan](../../conventions/structure/plans/019-bug-fix-plan.md#gate-before-execution), and a PP it links as a
match, are the exception to the table: each executes only while its latest verdict is `PASS` or `PASS_WITH_FINDINGS`,
and on `FAIL` or `BLOCKED` its run records the verdict and stops. Otherwise no verdict stops the caller. No verdict
authorizes execution, a commit, or a push. The table's records go in the ledger only, per
[Check Records](../../conventions/structure/plans/022-check-records.md).

## Ledger

`local-tmp/quality/plan/<pp-id>__<YYYYMMDDTHHMMZ>.md`, with the columns and closing verdict block in
[the contract](../../development/workflow/quality-gate-contract/003-verdicts-ledger-and-relations.md#ledger). It is
never committed and is a run's only record; its verdict block also holds the commit and page revisions, per
[Revisions](../../conventions/structure/plans/012-revisions.md#revision-in-the-gate-verdict).

## Example Usage

```text
Run plan-quality-gate on WEBP-APP-SHP-PP-2026-0007 with mode normal.
```
