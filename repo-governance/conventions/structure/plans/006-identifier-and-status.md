---
description: >-
  Fixes the PP identifier and title, the allocation of its number, and the three statuses a PP moves through.
when_to_use: >-
  Use when creating a PP, naming a branch or worktree after one, or changing a PP status.
---

# Identifier and Status

[Back to Project Plan Convention](../plans.md)

## Identifier and Title

Every PP's title is `<id> - <outcome>`, where `<outcome>` is a short name for what the work achieves. A new id is a
scope, then `-PP-`, the four-digit year of creation, and a four-digit, zero-padded number.

| The plan                    | Its id                                                 |
| --------------------------- | ------------------------------------------------------ |
| spans more than one project | `<collection>-GEN-PP-<year>-<number>`                  |
| belongs to one project      | `<collection>-<category>-<project>-PP-<year>-<number>` |

A plan that spans projects is always `GEN`, whatever their categories. `<collection>` is the code of the wiki collection
that holds the plan, `<category>` the kind of project, and `<project>` a three-letter code. Example categories are `APP`
(application or product), `TOL` (tool, library, or command-line tool), `SIT` (sites), and `INF` (infrastructure). Codes
are uppercase and the adopter's own. It registers them on the Project Plans registry page of its wiki, which its
repository names, and registers a project's code before that project's first plan. An example id and title is
`WEBP-APP-SHP-PP-2026-0007 - Retire the legacy importer`.

The id never changes, even when the title does. Branch names, worktree paths, and scratch folders use its lowercase
form, such as `webp-app-shp-pp-2026-0007`.

## Number Allocation

Numbers count per scope and year, starting at `0001`. Before creating a PP, search the wiki for every title starting
`<scope>-PP-<year>-`, in every page state the wiki keeps, such as unpublished, archived, or trashed, reading every
result page. Take one more than the highest number found, or `0001` when none is found. After the create, search the id
again; when two PPs carry it, the earlier-created one keeps it, and the other's writer stops and reports both to the
owner, deleting neither. A number is never reused, so a PP is not permanently deleted: the search keeps finding it.

Unenforced by decision: a PP and the code registry live in a wiki, which no repository check reads.

## Status

A PP carries exactly one status, as the first line of its main page.

| Status line           | Means                                                  |
| --------------------- | ------------------------------------------------------ |
| `Status: Ready`       | complete and waiting; not being executed               |
| `Status: In progress` | being executed                                         |
| `Status: Done`        | the Execution Check recorded a verdict that permits it |

Status moves forward from `Ready` to `In progress` to `Done`, with one reverse edge: a PP that turns out not to be ready
returns from `In progress` to `Ready`. A [Bug-Fix Plan](019-bug-fix-plan.md) starts `In progress`. There is no idea
stage, no backlog, and no lifecycle folder. Closing a plan, called archival in these modules, means setting
`Status: Done`; nothing moves, so no link breaks.
