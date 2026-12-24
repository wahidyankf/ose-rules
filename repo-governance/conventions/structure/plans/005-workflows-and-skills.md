---
description: >-
  States which capability each plan lifecycle stage requires, and how workflows, skills, and agents divide
  responsibility for providing it.
when_to_use: >-
  Use when checking that a repository can run the whole plan lifecycle, or when deciding whether new guidance is a
  workflow or a skill.
---

# Workflows and Skills

[Back to Project Plan Convention](../plans.md)

The plan system describes pages; workflows and skills are what act on them. A repository that has adopted the page rules
but cannot execute, review, or close a plan has adopted half of it.

## Required Capabilities

Each capability must be reachable: by a named workflow, an equivalent local procedure, or a documented decision that it
does not apply.

| Stage            | Capability                                                               |
| ---------------- | ------------------------------------------------------------------------ |
| plan creation    | author a complete PP from the owner's request                            |
| plan execution   | run a PP or a local plan file, recording results as it goes              |
| quality review   | judge a PP against this convention and return a terminal verdict         |
| execution review | judge finished execution before the PP is set to `Done`                  |
| cleanup          | remove the artifacts the work created but the repository should not keep |

Quality review and execution review are separate because they ask different questions at different times: whether the
plan is sound before work starts, and whether the work matched it after it finishes. One execution workflow serves both
a PP and a local plan file.

## Workflow, Skill, Agent

| Form         | Owns                                                        |
| ------------ | ----------------------------------------------------------- |
| **workflow** | the sequence: ordered steps, gates, and what ends the stage |
| **skill**    | reusable judgement: how to decide well within those steps   |
| **agent**    | a bounded role with its own tools and its own stopping rule |

A workflow that also teaches judgement, or a skill that also prescribes sequence, duplicates the other. When both exist
for one concern, the workflow says what happens next and the skill says how to do it well.

## Decision Gates

Planning a PP has two mandatory decision gates: one before authoring begins, one after a complete draft. They do not
merge, per [Decision Gates](../../../development/agents/planning-capabilities/003-decision-gates.md). Each presents
mutually exclusive choices with exactly one recommendation and keeps an open alternative and a discussion alternative. A
[Bug-Fix Plan](019-bug-fix-plan.md) has no gates until it stops being one.

## Retired Names Do Not Linger

When a capability is retired or renamed, the old name is removed rather than aliased. An alias keeps a dead workflow
discoverable, and a corpus that still names it keeps routing work to something that no longer exists. Every retirement
names the replacement owner.
