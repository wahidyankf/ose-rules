---
description: >-
  Fixes the format, accessibility, naming, and content of the high-fidelity interface assets a plan attaches, one set
  per screen, state, and device.
when_to_use: >-
  Use when drawing, naming, or attaching an interface asset for a plan, or when reviewing one.
---

# Assets

[Back to Plan UI Design](../plan-ui-design.md)

Assets are attachments of the PP. They are design artifacts, not plan pages, and assets alone never justify a TRD
supporting page; that stays the [Technical Shape](../plans/003-technical-shape-and-companions.md) decision.

- **Format.** SVG by default, because it is deterministic and reviewable as text. Raster only where bitmap fidelity is
  material to the decision.
- **Accessibility.** Every SVG carries a unique `<title>` and `<desc>`, every embed carries a text alternative saying
  what the design shows, and no meaning relies on colour alone.
- **Naming.** `ui-<option>-<screen>[-<state>]-hifi-<device>.<ext>`, where `<option>` is the design's short name, `<ext>`
  is `svg` by default, and device is `desktop`, `tablet`, or `mobile`. A plan draws several screens, so the name takes a
  screen and an optional state; the plan's home screen may take the short form `ui-<option>-hifi-<device>.<ext>`. No
  `lofi` asset is produced.
- **Content.** Real product copy, and never a real account, credential, or personal value; see
  [Evidence Safety and Accessibility](../../../development/quality/manual-verification/005-evidence-safety.md).

Mockups are interface assets rather than conceptual diagrams, so the [Diagrams](../../writing/diagrams.md) authoring
rule does not govern them. A journey diagram is a conceptual diagram, and that rule governs it.
