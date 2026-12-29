---
description: >-
  Permits a TRD page alone or a TRD page with supporting pages, names what the TRD states, and fixes the contiguous
  numbered naming that ordered supporting pages and file companions must use.
when_to_use: >-
  Use when choosing between a single TRD page and supporting pages, when a plan changes a database schema, an API, a
  command-line command, or a lifecycle, or when naming or reordering companions.
---

# Technical Shape and Ordered Companions

[Back to Project Plan Convention](../plans.md)

The technical part of a PP is its TRD page, in one of two shapes:

- **single page**: the TRD alone; choose it when the design fits in one document a reader will actually finish.
- **with supporting pages**: the TRD plus ordered child pages; choose it when the design does not fit in one.

Growing from the first shape into the second is normal. The TRD lists each supporting page in the same change that
creates it, so the list never lags behind the tree.

## What the TRD States

The TRD, or a TRD supporting page, states four parts of a design wherever the plan's result has them: a changed database
schema, each changed API or command, each state machine, and what happens when each link, process, or machine fails.
[TRD Contents](020-trd-contents.md) holds each rule.

## Supporting Page Naming

The UI Design page takes no supporting pages, per [Plan UI Design](../plan-ui-design.md#the-ui-design-page). Each
supporting page is a child of the page it supports, usually the TRD, titled `NNN - Title`:

- `NNN` is exactly three digits, zero-padded: `001`, `002`, … `010`.
- Numbering starts at `001` and is contiguous. No gaps, no duplicates, no `000`.
- The title is short and describes the content: `007 - Release packaging`, not `007 - Part 7` or `007 - Misc`.
- The numeric order **is** the reading order.

Three digits rather than two because a set that outgrows `99` would otherwise have to be renumbered wholesale, and one
that outgrows `9` under two digits sorts `10` before `2` in every tool that sorts lexically.

Supporting pages sit in the wiki tree directly under the page they support, in ascending `NNN` order. A page out of that
order is moved, and the writer reads the tree and confirms the order before reporting the change. A writer that creates
a supporting page puts it at its position in the same task, per [Page Order](../plans.md#page-order).

## The TRD Declares the Order

The TRD lists every supporting page as a link, in numeric order. That list is the contract: a page missing from the
list, or listed but missing from the tree, is a failure. The ordinal tells a reader the sequence but not the reason for
it, and the TRD is where the sequence is explained.

## Renumbering Is Atomic

Inserting a page between `003` and `004` renumbers everything from `004` upward, updates the list, and updates every
inbound link, in one change. There is no `003a`, no `003.5`, and no reuse of a number freed by a deletion. This costs
more than appending, and that cost keeps the ordinals meaningful.

## The Same Rule Elsewhere

An ordered companion set that a repository stores as files is named `NNN-descriptive-kebab-case.md`, with the same
numbering and reading order, and its entrypoint links each companion in that order. A reader who learns the rule once
should not have to learn a second variant.
