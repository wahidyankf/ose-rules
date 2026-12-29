---
description: >-
  States what shows the UI Design page rules followed or violated, and records their enforcement disposition.
when_to_use: >-
  Use when checking a plan's UI Design page against Plan UI Design, or when deciding how its rules are enforced.
---

# Observations and Enforcement

[Back to Plan UI Design](../plan-ui-design.md)

## Followed

- An interface-changing plan has a child page `UI Design` directly after the PRD.
- That page shows one high-fidelity design of every screen and has no child pages.
- Every row of the page's routes, states, and viewports table has its design on the page.
- Every acceptance criterion that names a screen appears in at least one journey.
- The screens appear in the order the user meets them, the start screen first, each with its main state first.

## Violated

- The design lives in a section or supporting page of the TRD or the PRD.
- A plan with no interface change carries an empty UI Design page.
- A plan carries alternative designs, a comparison of them, or a low-fidelity drawing.
- Only one screen is drawn, or a listed screen has no design.
- A journey exists only as a sentence.
- The screens are out of the order the user meets them, or a screen shows another state before its main state.

## Enforcement

Unenforced by decision: no check in this catalog reads a wiki. Each violation above is a finding for the
[plan quality gate](../../../workflows/quality/plan-quality-gate.md). Its checker asks whether the UI Design page is
complete: every row of its routes, states, and viewports table has its high-fidelity design at each listed viewport, and
every acceptance criterion that names a screen is in at least one journey diagram. A missing screen design or a missing
journey is a blocking finding, rated `HIGH`, so a plan is not judged piece by piece.
