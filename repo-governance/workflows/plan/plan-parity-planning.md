---
name: plan-parity-planning
description: >-
  Plans one objective across parity repositories: surveys each side, decides every difference in a deviation matrix, and
  authors one separately gated Project Plan per repository.
when_to_use: >-
  Use when the owner asks for Project Plans for one change across several repositories that keep a declared boundary in
  agreement.
---

# Parity Planning

## Entry

An objective must hold across two or more repositories in a parity relationship per
[Related Repositories](../../conventions/structure/related-repositories.md), and the owner asks for Project Plans per
[Authorization and Execution Record](../../conventions/structure/plans/010-authorization-and-execution-record.md).

- `objective` (`string`, required): the shared change.
- `repositories` (`string`, required): the parity set, at least two members.
- `target-status` (`enum`: `Ready`, `In progress`; optional, default the adopter's recorded status).

## Sequence

1. **Record the parity identity before any mutation.** One worktree name and branch name serve every repository. Reuse
   an existing worktree or branch only with proof it belongs to this objective; otherwise choose one free common name. A
   repository whose route needs neither records `not applicable` and why.
2. **Survey each repository from its files,** never memory. Rerun a survey older than its repository's latest change.
3. **Build the deviation matrix.** Each difference is one row: the dimension, each repository's current state, and
   candidate resolutions (align, deviate deliberately, or drop). Two rows are always present: where each repository
   keeps its rationale, and which local constraints, such as access or delivery, bind each side.
4. **Run the first decision gate.** Every row gets a decision and justification per
   [Decision Gates](../../development/agents/planning-capabilities/003-decision-gates.md); a row needing outside
   evidence is flagged. No plan is authored while a row is undecided.
5. **Research the flagged rows,** citing authoritative sources; with none flagged, record skipping research and why.
6. **Run the second decision gate** on the research. A contradicting finding reopens its row.
7. **Author one PP per repository** through [Planning](plan-planning.md). Each TRD states the resolutions that bind it
   and links its siblings by id, and each Delivery page writes the rationale where the matrix placed it, updates any
   governance the decisions change, and captures its own learnings. No plan says how a sibling performs its work, per
   [Delivery Seams and Ownership](../../development/agents/planning-capabilities/005-delivery-seams-and-ownership.md).
8. **Gate each PP separately** with the [Quality Gate](../quality/plan-quality-gate.md).
9. **Report the deviation count:** deliberate and silent deviations, silent being zero.

## Exit

Every repository holds a PP whose quality gate returned a terminal verdict, and every matrix row carries a decision and
justification.

Outputs: `plans` (`string`, one PP id per repository), `deviation-matrix` (`table`, kept with the run's scratch report
and applied in each PP), and the deviation count. Partial outcome: a repository whose plan failed keeps its draft and
blocking finding; the other plans stand. An uncovered difference found after authoring reopens step 3. The run fails
when a gate is abandoned with a row undecided.

## Example Usage

```text
Run plan-parity-planning with objective "align the error codes" and repositories "web-app mobile-app".
```

## Adopter Decision: Plans Only or Through Delivery

| Option                  | After the plans exist                                                               | Trade-off                                      |
| ----------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------- |
| plans only              | each plan waits for its own Execution run                                           | plans are reviewable first; one more hand-off  |
| continue into execution | Execution starts once every plan exists and a gate settles order and failure policy | one run from matrix to delivery; no review gap |

Record the default. Either way, each repository keeps its own delivery route, gates, and cleanup.

## Why Every Difference Is a Row

Parity drifts through differences nobody chose. Recording each with a decision makes divergence reviewable. This
workflow implements [Explicit Over Implicit](../../principles/explicit-over-implicit.md) and
[Evidence Over Assertion](../../principles/evidence-over-assertion.md).
