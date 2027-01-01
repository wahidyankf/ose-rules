---
description: >-
  Defines the Project Plan (PP): one wiki page tree outside every repository, what it may carry, where the records of
  its checks stay, and the modules that hold the whole plan system.
when_to_use: >-
  Use when creating, numbering, gating, executing, or closing a plan, or when adopting the plan system into a
  repository.
---

# Project Plan Convention

A Project Plan (PP) is a durable, checkable record of intended work. It exists so that someone who was not present when
the work was designed, including a cold executor picking it up months later, can carry it out, verify it, and know when
it is finished.

This entrypoint is deliberately short. The modules below hold the complete rule, and each is independently readable.

## Where a PP Lives

A PP is one main page in the adopter's wiki, with its child pages, in the "Project Plan" section of the project that
owns the work. A plan spanning several projects of one collection sits in the collection's own "Project Plan" section.
**No repository folder holds plans.** A repository file names a PP by its id, never by the wiki host or a workspace
address.

A wiki here is any page-based documentation system that offers nested pages, attachments, and a revision number per
page. The adopter records once which wiki it uses, the tool agents read and write it with, and the collections that hold
plans.

Work below a PP needs no wiki, per [Planning Tiers](plans/001-planning-tiers-and-local-plans.md).

## Page Order

Child pages sit in the wiki tree in their reading order. The plans inside a "Project Plan" section go newest first: the
plan with the highest year and number is the first child, so the most recent plan is read first. Numbered supporting
pages under a page go lowest number first, per
[Technical Shape](plans/003-technical-shape-and-companions.md#supporting-page-naming). A writer that creates a plan or a
supporting page puts it at its position in the same task, with the wiki's move command, and confirms the order by
reading the tree.

A reader opening a section wants the current plan first, and a reader of supporting pages wants them in the order they
are read. The rule is followed when a section lists `PP-2026-0003` above `PP-2026-0002` above `PP-2026-0001`. It is
violated when a newly created plan is left below older ones, or supporting pages sit out of numeric order. Unenforced by
decision: no check in this catalog reads a wiki.

## Parts of a PP

A PP is a main page that holds only an overview, plus the BRD, PRD, TRD, and Delivery child pages that
[Required Documents](plans/002-required-documents.md) names, and a UI Design page between the PRD and the TRD when the
plan creates or materially changes a user interface. A [Bug-Fix Plan](plans/019-bug-fix-plan.md) is one page. Its id,
title, and status follow [Identifier and Status](plans/006-identifier-and-status.md).

## Permitted Content

A PP carries what a cold executor needs: commands, repository paths, revisions, and names of the systems it changes. It
never carries a password, secret, token, private key, API key, or other credential, whole or partly masked; a
placeholder such as `<api-token>` stands in for one. Whether it may carry host names or private addresses is the
adopter's recorded decision under its security conventions, and nothing recorded means it may not.

## Check Records

The [quality gate](../../workflows/quality/plan-quality-gate.md) is manual. Its verdict, and every other record of a
check of the plan, stays in that check's working ledger and reaches no plan page, per
[Check Records](plans/022-check-records.md). The ledger stays in the repository's scratch location and is never
committed. No tracked file in a repository records a gate verdict for a PP.

## Modules

1. [Planning Tiers and Local Plans](plans/001-planning-tiers-and-local-plans.md)
2. [Required Documents](plans/002-required-documents.md)
3. [Technical Shape and Ordered Companions](plans/003-technical-shape-and-companions.md)
4. [Delivery Contract](plans/004-delivery-contract.md)
5. [Workflows and Skills](plans/005-workflows-and-skills.md)
6. [Identifier and Status](plans/006-identifier-and-status.md)
7. [Evidence and Quality](plans/007-evidence-and-quality.md)
8. [Knowledge Capture and Archival](plans/008-knowledge-capture-and-archival.md)
9. [Portability](plans/009-portability.md)
10. [Authorization and Execution Record](plans/010-authorization-and-execution-record.md)
11. [Phase Boundaries and Delivery Choices](plans/011-phase-boundaries-and-delivery-choices.md)
12. [Revisions](plans/012-revisions.md)
13. [File Impact](plans/013-file-impact.md)
14. [Dependency Graph and Recovery](plans/014-dependency-graph-and-recovery.md)
15. [Execution Graph and Worktrees](plans/015-execution-graph-and-worktrees.md)
16. [Evidence Files](plans/016-evidence-files.md)
17. [Learning Triage](plans/017-learning-triage.md)
18. [Learning Routing](plans/018-learning-routing.md)
19. [Bug-Fix Plan](plans/019-bug-fix-plan.md)
20. [TRD Contents](plans/020-trd-contents.md)
21. [Owner Sittings](plans/021-owner-sittings.md)
22. [Check Records](plans/022-check-records.md)

## Conditional Conventions

Some plans carry more than every plan does. Each of these applies only when its trigger holds, and each adds to this
convention without restating it.

| Convention                                                  | Applies when a plan                                                                      |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [Plan Specification Changes](plan-specification-changes.md) | changes observable behaviour, an interface, architecture, or an executable specification |
| [Plan Migrations](plan-migrations.md)                       | moves, copies, normalizes, replaces, or retires data, configuration, or structure        |
| [Plan UI Design](plan-ui-design.md)                         | creates or materially changes a user interface                                           |

## What This Convention Does Not Decide

It does not decide what a repository should plan, how large a plan should be, or which delivery mode, pull request,
direct [landing](plans/009-portability.md#what-landed-means), or local-only landing, a repository uses for the work a PP
describes.
