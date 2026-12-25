---
description: >-
  Keeps each project's design documents as the latest snapshot at the context, container, component, and deployment
  views, adds one System Landscape for each group of two or more projects, and updates them before a plan closes.
when_to_use: >-
  Use when writing or updating a design document or a System Landscape, or before closing a plan that changed a system.
---

# Design Documents

A project's design documents describe the system as it is now, in short pages that a newcomer reads from the widest view
to the narrowest. A group of related projects, such as one wiki collection, adds a System Landscape.

## The Pages

| Page             | One per                       | Answers                                                              |
| ---------------- | ----------------------------- | -------------------------------------------------------------------- |
| System Landscape | group of two or more projects | how the projects relate to each other, people, and outside systems   |
| Context          | project                       | what the system does, for whom, and what it talks to                 |
| Container        | project                       | which separately running parts exist, and how they talk              |
| Component        | project                       | what is inside the main containers, and which way dependencies point |
| Deployment       | environment of each project   | which nodes run the system there, and what runs on each              |

There is no Code page, because the code, its tests, and its specifications show how each module is written. A group with
one project has no System Landscape.

## Rules

- **Latest snapshot.** A design document and a System Landscape **must** describe the system as it is now. A plan is a
  work record and is not kept current.
- **Updated before closing.** Before a plan closes, the design documents of each project it changed, and their System
  Landscape, **must** match the result, or the plan records that nothing in them changed. Reason: a closed plan is not
  read again, so a change that stays only there is lost.
- **Specifications stay.** Specifications and decision records **must** stay where they are; a design document replaces
  neither. Where one disagrees with a specification, the specification governs and the page is corrected. Reason: code
  cannot say what should happen or why a choice was made.
- **Diagrams.** A diagram follows [Diagrams](../writing/diagrams.md), and labels its elements and relationships as
  [C4 Architecture Model](../../development/quality/architecture/c4-architecture-model.md) requires. That standard still
  decides which views a specification corpus's architecture model draws.

## Where They Live

In the adopter's wiki, under the project that owns the system; the System Landscape sits with the group's own pages. An
adopter with no wiki records where it keeps them.

## Enforcement

Unenforced by decision in this catalog: the pages live outside every repository, so no repository check reads them. The
closing read-back checks them, per
[The Closing Sequence](plans/008-knowledge-capture-and-archival.md#the-closing-sequence).

## Principles

This convention implements [Documentation First](../../principles/documentation-first.md), because the design is written
where a newcomer looks, and [One Source Per Fact](../../principles/one-source-per-fact.md), because behaviour and
decisions stay in their own records.
