---
name: 002-layout-keep-rules-and-plan-boundary
description: >-
  Maps a single progress file onto the five state files, fixes which records each rewrite keeps, and keeps plan progress
  out of the folder.
when_to_use: >-
  Use during Task State Compaction when the folder holds one progress file instead of the five, when a rewrite decides
  what to keep, or when a task is plan-mediated.
---

# Task State Compaction — Layout, Keep Rules, and Plan Boundary

[Back to Task State Compaction](../task-state-compaction-execution.md)

## The Five Files

The folder holds five files:

| File           | Holds                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| `GOAL.md`      | the goal verbatim (`G`); owner instructions and rule decisions (`O-`); limits and exceptions (`L-`)   |
| `TODO.md`      | items (`T-`) with status, dependency, and evidence                                                    |
| `DECISIONS.md` | pending decisions (`P-`) with their options and the items they block                                  |
| `PROGRESS.md`  | dated notes, collapsed done items, and compaction entries (`C-`)                                      |
| `HANDOFF.md`   | writer, resume order, checkouts (`X-`), blockers (`B-`), file ledger (`F-`), facts (`K-`), next steps |

An ID is a prefix and a number, and once assigned, it is never reused.

## Splitting a Single Progress File

Outside a plan,
[Task Tracking](../../../development/agents/task-tracking/003-bindings-and-verification.md#outside-a-plan) keeps one
progress file as the written record. Its first compaction splits that file once into the five files, by this map:

| Progress file holds                | Goes to                        |
| ---------------------------------- | ------------------------------ |
| the goal                           | `GOAL.md`, `G`                 |
| owner instructions, rule decisions | `GOAL.md`, `O-`                |
| limits and exceptions              | `GOAL.md`, `L-`                |
| items with their status            | `TODO.md`, `T-`                |
| open questions                     | `DECISIONS.md`, `P-`           |
| blockers, file touches, facts      | `HANDOFF.md`, `B-`, `F-`, `K-` |
| in-flight checkouts                | `HANDOFF.md`, `X-`             |
| writer, resume order, next steps   | `HANDOFF.md`                   |
| dated notes                        | `PROGRESS.md`                  |

The progress file goes through the workflow like any original: scanned in step 1, archived in step 3, and rewritten into
staging in step 5. The writer assigns IDs in progress-file order while building the ledger in step 4. The swap removes
the progress file in step 7, once its archive copy is verified byte for byte.

## Keep Rules

Step 5 keeps every record of the kinds `G`, `O-`, `L-`, `P-`, `B-`, `X-`, `F-`, and `K-`, every `C-` entry verbatim, and
every `T-` item except one that is done and cites a SHA or PR.

- Owner text is quoted verbatim, with its source and date.
- A superseded `O-` record reads `superseded by O-<id>` and quotes the statement that replaced it.
- A done `T-` that cites a SHA or PR collapses to one line: its ID, its outcome, and that SHA or PR.
- A dated note in PROGRESS.md keeps its full text, except that a note recording only such a done item collapses with
  that item.
- HANDOFF.md's resume order and next steps are rewritten to the current state. The superseded text stays in the archive
  copy.

## Scan Rules

The scan set is the five state files that exist, every file in `archive/`, and the progress file when one exists. It
never includes `quarantine/`, a temporary list, or any other file in the folder, because another session may own those,
and the writer leaves them as found. The list is NUL-delimited, as `--file-list` requires, and each entry is a path
relative to the repository root, so every hit can be located. An absolute path can print as `<blocked-path>`, and that
hit cannot be located.

The scanner's exit decides first, and its finding lines name the detector:

- **Exit 0**: clean. The run continues.
- **Exit 1**: read each finding line, `[public-safety] finding <detector> <path>:<line>`. A detector other than
  `maintainer-path`, `internal-address`, or `internal-hostname` is a credential hit, and the run ends as Secret found.
  When every detector is one of those three, the hits are term hits: an absolute home path, a private address, or an
  internal hostname. Those are ordinary content in a state file, so the run continues. The owner is told each path and
  line in the final report, never the value, and no copy is moved.
- **Any other exit**: Scan unavailable.

The writer also reads each scanned file. Secret-shaped text it recognises, such as a password or key assignment, a
token, or a private key block, is a credential hit, reported by path and line. Reading never clears a scanner finding,
and the scanner stays mandatory. The pinned command passes a generic password assignment with exit 0, which is why
reading is also required.

## Verification Checks

Step 6 of the workflow passes only when every check holds:

- Each kept ledger row, each `C-` entry, and each dated note appears in the staged files with its status, or as a
  collapsed line with its SHA or PR.
- The open, blocked, authorising, and superseded counts per kind match the ledger.
- The goal in GOAL.md matches the archived goal byte for byte.
- When a takeover or self-naming wrote GOAL.md or HANDOFF.md, the staged copies hold the `O-` record and this session's
  label.
- The scan rules of step 1 pass on every staged file, and the writer's reading finds no credential. Term hits alone do
  not fail the check, but the owner is told each one.
- Each staged file ends at or below `limit` lines, unless it holds only records the Keep Rules keep verbatim. Such a
  file does not fail, and the Log entry names it.

## Plan Progress Stays on the Plan

A plan-mediated task's progress record is its plan, its Delivery page or local plan file, as the
[Delivery Contract](../../../conventions/structure/plans/004-delivery-contract.md#single-progress-surface) sets out.
These state files never copy a plan's checklist, its ticks, or its status, because two written records drift apart.
HANDOFF.md may point to the plan, and its resume order says where to read the status.
