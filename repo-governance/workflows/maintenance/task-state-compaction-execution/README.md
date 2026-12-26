---
name: task-state-compaction-execution
description: >-
  Indexes the modules that explain how a task state compaction handles pending decisions, resumption, writes, the layout
  of a single progress file, and what each rewrite keeps.
when_to_use: >-
  Use when a task compaction reaches a pending decision, when a resumed session reads a compacted folder, or when a
  compaction's writes need their reason.
---

# Task State Compaction Modules

Read with the [Task State Compaction](../task-state-compaction-execution.md) entrypoint.

## Directory Map

- [001 Decisions, Resume, and Writes](001-decisions-resume-and-writes.md)
- [002 Layout, Keep Rules, and Plan Boundary](002-layout-keep-rules-and-plan-boundary.md)
- [003 Automatic Trigger](003-automatic-trigger.md)
