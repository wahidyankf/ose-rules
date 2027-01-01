---
description: >-
  Requires a plan that creates or materially changes a user interface to carry one complete high-fidelity design, with
  no alternatives, on a UI Design child page, and to trace device-level proof through delivery.
when_to_use: >-
  Use when a formal plan creates or materially changes user interface behaviour.
---

# Plan UI Design

Interface work is cheapest to change before it is built and hardest to review from prose. This convention makes a plan's
interface design reviewable before implementation and its result provable afterwards.

It adds to the [Project Plan Convention](plans.md).

## One Design, High Fidelity Only

A plan draws no design alternatives. The UI Design page carries one design, in high fidelity only: no low-fidelity
drawing is produced, and no alternative or comparison of alternatives is recorded. The owner iterates on the plan's
design before execution, so comparing alternatives inside the plan has no use, and reads the design at the fidelity it
will be built at. [Interface Design](../../development/quality/manual-verification/004-interface-design.md) says the
same of the drawing itself.

Before drawing, inventory the components and tokens already present, so they are reused, and study how comparable
products handle the task. Judge the design on the smallest device class it must serve first, since a layout that only
works wide cannot be built there.

Where another product is studied, record which disciplines are adopted and which visual or product choices are rejected.
A reference is evidence, not permission to copy another identity.

## Assets

Every design is an accessible high-fidelity asset attached to the PP, named
`ui-<design>-<screen>[-<state>]-hifi-<device>.<ext>`, per [Assets](plan-ui-design/001-assets.md).

## The UI Design Page

A formal plan that creates or materially changes a user interface carries a child page titled `UI Design`, a peer of the
PRD and the TRD, placed between them. Its child pages are then, in this order: BRD, PRD, UI Design, TRD, Delivery. A
plan that neither creates nor materially changes a user interface has no UI Design page and keeps four child pages. A
[Bug-Fix Plan](plans/019-bug-fix-plan.md) keeps its single page.

The design answers the PRD's requirements, and the TRD builds what the design specifies, so it belongs to neither.

The UI Design page carries that one design. It embeds its assets and states:

- the user, their job, the interface states, and the real copy;
- the design's behaviour across devices, its trade-offs, its palette, type, and layout tokens, and the components it
  introduces or reuses;
- keyboard, focus, error, empty, loading, reduced-motion, and responsive behaviour; and
- one table of the affected routes or screens, their rendered states, and the supported viewport classes.

The page is complete. It shows every screen the plan creates or changes, in high fidelity, at each viewport class that
screen's acceptance criteria name, with the states that change its layout. It shows every user journey of the plan as a
diagram from its entry point to its outcome, each step naming its screen and the acceptance criteria it serves. The
screens are shown in the order the user meets them, the start screen first, and each screen shows its main state before
its other states. A design that shows one screen leaves the rest to the builder, and a flow nobody drew is found broken
only when it is built.

The UI Design page has no supporting pages.

The pages around it keep their own parts:

- **PRD.** Each interface-affecting acceptance criterion links to the UI Design page and still names its screens,
  states, and viewports, as [below](#acceptance-and-delivery).
- **TRD.** It says how the design is built and links to the UI Design page, copying none of it.
  [File Impact](plans/013-file-impact.md) stays with the TRD, and its tree names every implementation, test,
  specification, and asset path.
- **Main page.** It shows at least one high-fidelity asset of the design and links the UI Design page, so the direction
  is visible before the design is read.

An existing plan, whatever its shape, is moved to this shape when its PRD, design, or Delivery content is next changed.
A change to its status, Learnings, or execution record does not count. A finished plan, at `Status: Done`, stays as it
is. Until it moves, the checker raises no finding on its UI Design page or its placement, including alternatives drawn
before the one-design rule, and none on the page's completeness (rows, states, and journeys).

What shows these rules followed or violated, and how they are enforced, is in
[Observations and Enforcement](plan-ui-design/002-observations-and-enforcement.md).

## Acceptance and Delivery

Each interface-affecting acceptance criterion names its affected routes or screens, rendered states, and supported
viewport classes.

The Delivery page traces design, implementation, and accessibility checks. It then carries a manual check of that route,
state, and viewport matrix against the running result, at the exact address it is served from, recording a pass or fail
for each combination without private values. Automation, code inspection, inferred layout, and static assets supplement
that check; none replaces it.

Every interface-affecting plan, whatever its size, also carries the
[Exploratory and Usability Review](../../workflows/quality/exploratory-usability-review.md) as required checkpoints,
with its findings routed to Learnings. Captures follow [Evidence Files](plans/016-evidence-files.md).

## Modules

1. [Assets](plan-ui-design/001-assets.md)
2. [Observations and Enforcement](plan-ui-design/002-observations-and-enforcement.md)

## Principles

This convention implements [Accessibility First](../../principles/accessibility-first.md), because every asset carries a
text alternative from its first draft, and [Evidence Over Assertion](../../principles/evidence-over-assertion.md),
because the running interface is checked at each route, state, and viewport.
