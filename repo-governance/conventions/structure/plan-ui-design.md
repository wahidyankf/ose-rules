---
description: >-
  Requires a plan that changes a user interface to carry its exploration as accessible assets, document the selected
  design on a UI Design child page, and trace device-level proof through delivery.
when_to_use: >-
  Use when a formal plan creates or materially changes user interface behaviour.
---

# Plan UI Design

Interface work is cheapest to change before it is built and hardest to review from prose. This convention makes a plan's
interface design reviewable before implementation and its result provable afterwards.

It adds to the [Project Plan Convention](plans.md). How alternatives are produced, how one is selected, and why the rest
record their reasons belong to
[Interface Alternatives](../../development/quality/manual-verification/004-interface-alternatives.md); this convention
fixes how a plan carries them.

## High Fidelity Only

A plan's interface exploration has no low-fidelity stage. Every alternative that
[Interface Alternatives](../../development/quality/manual-verification/004-interface-alternatives.md) requires is drawn
directly in high fidelity, at desktop, tablet, and mobile, with the same representative task and content, so the
comparison is between designs rather than between examples. The owner reads designs at the fidelity they will be built
at.

Where another product is studied, record which disciplines are adopted and which visual or product choices are rejected.
A reference is evidence, not permission to copy another identity.

## Assets

Assets are attachments of the PP. They are design artifacts, not plan pages, and assets alone never justify a TRD
supporting page; that stays the [Technical Shape](plans/003-technical-shape-and-companions.md) decision.

- **Format.** SVG by default, because it is deterministic and reviewable as text. Raster only where bitmap fidelity is
  material to the decision.
- **Accessibility.** Every SVG carries a unique `<title>` and `<desc>`, every embed carries a text alternative saying
  what the design shows, and no meaning relies on colour alone.
- **Naming.** `ui-<option>-hifi-<device>.<ext>`, where `<ext>` is `svg` by default and device is `desktop`, `tablet`, or
  `mobile`. No `lofi` asset is produced.
- **Content.** Real product copy, and never a real account, credential, or personal value; see
  [Evidence Safety and Accessibility](../../development/quality/manual-verification/005-evidence-safety.md).

Mockups are interface assets rather than conceptual diagrams, so the [Diagrams](../writing/diagrams.md) authoring rule
does not govern them.

## The UI Design Page

A formal plan that creates or materially changes a user interface carries a child page titled `UI Design`, a peer of the
PRD and the TRD, placed between them. Its child pages are then, in this order: BRD, PRD, UI Design, TRD, Delivery. A
plan that changes no interface has no UI Design page and keeps four child pages. A
[Bug-Fix Plan](plans/019-bug-fix-plan.md) keeps its single page.

The design answers the PRD's requirements, and the TRD builds what the design specifies, so it belongs to neither.

The UI Design page shows the selected alternative: it embeds its assets, compares all the alternatives, each labelled
selected or not selected, with the reason for the selection beside the comparison, and states:

- the user, their job, the interface states, and the real copy;
- the selected alternative's behaviour across devices, its trade-offs, its palette, type, and layout tokens, and the
  components it introduces or reuses;
- keyboard, focus, error, empty, loading, reduced-motion, and responsive behaviour; and
- one table of the affected routes or screens, their rendered states, and the supported viewport classes.

Each alternative that was not selected has its own supporting page under the UI Design page, titled
`NNN - Alternative <name>` under
[Supporting Page Naming](plans/003-technical-shape-and-companions.md#supporting-page-naming). That page holds the
alternative's high-fidelity assets, its behaviour across devices, and the reason it was not selected. The UI Design page
lists and links those pages in numeric order, and has supporting pages for non-selected alternatives only, which keeps
the design page itself short.

The pages around it keep their own parts:

- **PRD.** Each interface-affecting acceptance criterion links to the UI Design page and still names its screens,
  states, and viewports, as [below](#acceptance-and-delivery).
- **TRD.** It says how the design is built and links to the UI Design page, copying none of it.
  [File Impact](plans/013-file-impact.md) stays with the TRD, and its tree names every implementation, test,
  specification, and asset path.
- **Main page.** It shows at least one selected high-fidelity asset and links the UI Design page, so the direction is
  visible before the design is read.

Followed: an interface-changing plan has a child page `UI Design` directly after the PRD, that page shows only the
selected design's assets, and each other alternative is a numbered supporting page with high-fidelity assets at three
device classes. Violated: the design lives in a section or supporting page of the TRD or the PRD, a plan with no
interface change carries an empty UI Design page, a low-fidelity asset is produced or embedded, a non-selected
alternative's assets sit on the UI Design page, or an alternative exists only as text.

An existing plan whose design sits under the TRD is moved to this shape when it is next changed, not before.

Unenforced by decision: no check in this catalog reads a wiki. Each violation above is a finding for the
[plan quality gate](../../workflows/quality/plan-quality-gate.md).

## Acceptance and Delivery

Each interface-affecting acceptance criterion names its affected routes or screens, rendered states, and supported
viewport classes.

The Delivery page traces exploration, selection, implementation, and accessibility checks. It then carries a manual
check of that route, state, and viewport matrix against the running result, at the exact address it is served from,
recording a pass or fail for each combination without private values. Automation, code inspection, inferred layout, and
static assets supplement that check; none replaces it.

Every interface-affecting plan, whatever its size, also carries the
[Exploratory and Usability Review](../../workflows/quality/exploratory-usability-review.md) as required checkpoints,
with its findings routed to Learnings. Captures follow [Evidence Files](plans/016-evidence-files.md).

## Principles

This convention implements [Accessibility First](../../principles/accessibility-first.md), because every asset carries a
text alternative from its first draft, and [Evidence Over Assertion](../../principles/evidence-over-assertion.md),
because the running interface is checked at each route, state, and viewport.
