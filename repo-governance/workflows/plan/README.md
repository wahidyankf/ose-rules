---
name: plan
description: >-
  Indexes the plan-lifecycle workflows, from authoring a Project Plan through reviewing finished execution before it
  closes, and the companion workflows for scheduling, handover, and parity planning.
when_to_use: >-
  Use when starting any stage of the plan lifecycle, or when checking that a repository can run the lifecycle end to
  end.
---

# Plan Workflows

Three lifecycle workflows live here, with three companion workflows listed after them. The quality gate lives in
[`quality/`](../quality/README.md) beside every other gate, and cleanup lives in
[`maintenance/`](../maintenance/README.md), because work that is not a plan also leaves artifacts behind.

| Workflow                                        | Ends when                                               |
| ----------------------------------------------- | ------------------------------------------------------- |
| [Planning](plan-planning.md)                    | a complete Project Plan has its quality-gate verdict    |
| [Execution](plan-execution.md)                  | every checkpoint of a PP or local plan file is terminal |
| [Quality Gate](../quality/plan-quality-gate.md) | an advisory verdict is recorded on the PP's main page   |
| [Execution Check](plan-execution-check.md)      | a terminal execution verdict permits or blocks `Done`   |

Together with [Gherkin Implementation Review](../quality/gherkin-implementation-review.md) and
[Dev Artifact Clean-Up](../maintenance/dev-artifact-clean-up.md), these cover the whole lifecycle. A repository missing
one of them has a stage nobody owns.

## Companion Workflows

| Workflow                                                    | Ends when                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| [Multi-Plans Execution](multi-plans-execution.md)           | every scheduled PP has a recorded status and cross-plan themes are routed |
| [Plan Handover and Takeover](plan-handover-and-takeover.md) | a resumable record exists, or resumed work is classified and handed on    |
| [Parity Planning](plan-parity-planning.md)                  | each repository in a parity set holds a gated PP, every deviation decided |

## Directory Map

- [Planning](plan-planning.md)
- [Execution](plan-execution.md)
- [Execution Check](plan-execution-check.md)
- [Multi-Plans Execution](multi-plans-execution.md)
- [Plan Handover and Takeover](plan-handover-and-takeover.md)
- [Parity Planning](plan-parity-planning.md)
