---
description: >-
  Permits a TRD page alone or a TRD page with supporting pages, requires the TRD to state a changed database schema,
  each changed API or command, and each state machine, and fixes the contiguous numbered naming that ordered supporting
  pages and file companions must use.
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

Three parts of a design go on the TRD, or on a TRD supporting page. A plan that touches no database, no such interface,
or no lifecycle says nothing about it.

- **Database schema.** A formal plan whose work creates or changes a database schema states that schema: every table it
  adds or changes with its columns, keys, and constraints, and an entity relationship diagram drawn as a Mermaid
  `erDiagram`. It is followed when the TRD lists the tables and carries the diagram. It is violated when the plan adds
  or changes a table and the TRD names only the engine, or describes the data in prose alone. A schema left to the
  executor is decided mid-execution, with less context, and cannot be reviewed before it is built.
- **Interfaces.** A formal plan that adds, renames, removes, or changes an API (an endpoint, a channel or event, an
  agent tool) or a command-line command or flag lists each such change, and a step that changes one during execution
  updates that page in the same change. It is followed when every such interface in the result is on that page. It is
  violated when an endpoint or command exists that the TRD does not list. An interface is a contract with its callers; a
  change that is not written down is found by the caller when it breaks.
- **State machines.** A formal plan whose result has things with a lifecycle states each state machine: its states, and
  for each transition the event that causes it, any guard, and who or what may cause it. A state machine with more than
  two states is also drawn as a Mermaid `stateDiagram-v2`. It is followed when every state column or status field of the
  plan's data model and every status the interface shows has its states and transitions on that page. It is violated
  when a status exists in the schema, an API, or a screen with no stated transitions, or states are named only inside
  prose. States left implicit are decided differently by the server, the client, and the tests.

All three are unenforced by decision: no check in this catalog reads a wiki. The
[plan quality gate](../../../workflows/quality/plan-quality-gate.md) checks them together: a schema, an interface, or a
status in the plan's result that the TRD does not state is a blocking finding, rated `HIGH`. The
[Execution Check](../../../workflows/plan/plan-execution-check.md) reports an interface in the result that the TRD does
not list.

## Supporting Page Naming

The UI Design page takes supporting pages for non-selected alternatives only, per
[Plan UI Design](../plan-ui-design.md#the-ui-design-page). Each supporting page is a child of the page it supports,
usually the TRD, titled `NNN - Title`:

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
