---
name: 003-automatic-trigger
description: >-
  Makes task state compaction start by itself: when a state folder counts as due, what checks it, and what the writer
  does with a report.
when_to_use: >-
  Use when a hook or the due check reports a state folder, when a harness has no such hook, or when changing the check.
---

# Task State Compaction — Automatic Trigger

[Back to Task State Compaction](../task-state-compaction-execution.md)

## Nobody Has to Ask

A compaction that waits for a person to ask, or for a file to reach its limit, comes late: a long task appends to its
state for hours, and finished and superseded entries pile up beside open ones. So the due check runs by itself.

## When a Folder Is Due

The check looks at active state folders: those under `local-tmp/` that hold `HANDOFF.md` or a progress file and have a
state file changed in the last 24 hours. One is due when either trigger holds:

- `size`: a state file exceeds `limit` lines;
- `growth`: its state files hold at least `growth` lines (default 200) more than right after its last compaction, or
  than zero when it was never compacted.

Step 8 of every run records that baseline in `archive/<stamp>--lines-after`: one number, the total lines of the state
files once the log entry is appended. A run started by either trigger is not `not-due`.

## Who Checks

`scripts/task-state-due.mjs` reports each due folder and changes nothing. The Claude Code and Codex hooks run it at
session start, which includes the restart after context compaction, on each prompt, and after tool use, where it reports
a folder at most once in 30 minutes. A session in a harness with no such hook runs the script after restored context and
when a unit of work closes.

## What a Report Requires

The writer of a reported folder compacts it before starting its next unit of work. A session that is not the writer
leaves it alone. Starting another unit while its own folder is reported due violates this rule.

## Enforcement

Detection is gated: the script's test runs in the repository's checks. Compacting itself is unenforced by decision,
because only the writer holds the context that a rewrite needs, and no check can write it.
