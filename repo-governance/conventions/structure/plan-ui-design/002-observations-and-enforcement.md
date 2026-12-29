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
- That page shows only the selected design's assets.
- Each other alternative is a numbered supporting page with high-fidelity assets at three device classes.
- Every row of the page's routes, states, and viewports table has its design on the page.
- Every acceptance criterion that names a screen appears in at least one journey.

## Violated

- The design lives in a section or supporting page of the TRD or the PRD.
- A plan with no interface change carries an empty UI Design page.
- A low-fidelity asset is produced or embedded.
- A non-selected alternative's assets sit on the UI Design page.
- An alternative exists only as text.
- Only one screen is drawn, or a listed screen has no design.
- A journey exists only as a sentence.

## Enforcement

Unenforced by decision: no check in this catalog reads a wiki. Each violation above is a finding for the
[plan quality gate](../../../workflows/quality/plan-quality-gate.md). Its checker asks whether the UI Design page is
complete: every row of its routes, states, and viewports table has its high-fidelity design at each listed viewport, and
every acceptance criterion that names a screen is in at least one journey diagram. A missing screen design or a missing
journey is a blocking finding, rated `HIGH`, so a plan is not judged piece by piece.
