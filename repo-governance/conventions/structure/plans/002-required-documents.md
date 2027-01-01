---
description: >-
  Requires every formal plan to be one main page with BRD, PRD, TRD, and Delivery child pages, plus a UI Design page
  when it creates or materially changes a user interface, one H4 per acceptance criterion, no decision log, and no time
  estimate.
when_to_use: >-
  Use when creating a PP, reviewing one for completeness, writing acceptance criteria, or deciding whether a page may
  state a time estimate.
---

# Required Documents

[Back to Project Plan Convention](../plans.md)

Every formal plan is one main wiki page with four child pages, in this order: `BRD - Business Requirement Document`,
`PRD - Product Requirement Document`, `TRD - Technical Requirement Document`, and `Delivery`. A plan that creates or
materially changes a user interface carries a fifth, `UI Design`, between the PRD and the TRD, per
[Plan UI Design](../plan-ui-design.md#the-ui-design-page); a plan that neither creates nor materially changes a user
interface has none. The main page is the PP itself. The one exception is a [Bug-Fix Plan](019-bug-fix-plan.md), whose
single page carries these roles as sections.

| Page      | Answers                                                                                     |
| --------- | ------------------------------------------------------------------------------------------- |
| main page | an overview only, as below                                                                  |
| BRD       | the business goal, the roles it serves, the outcomes, the non-goals, the business risks     |
| PRD       | personas, user stories, acceptance criteria, product scope, product risks                   |
| UI Design | the interface design, only where the plan creates or materially changes a user interface    |
| TRD       | how it will be built, per [Technical Shape](003-technical-shape-and-companions.md)          |
| Delivery  | phases, waves, and steps with their criteria, checkpoints with proof, and the execution DAG |

The main page holds the `Status:` line first, a one-line takeaway, a short overview (why, scope, done-when, and how),
one line pointing to any open question on the TRD, links to its child pages, and the Learnings section. It holds nothing
that a child page owns, and no record of a check of the plan, per [Check Records](022-check-records.md).

The overview names prerequisites on one line, `Depends-on: <PP id>[, <PP id> ...]`. Each named PP must exist, and
execution starts only once each is satisfied, per [Between Plans](014-dependency-graph-and-recovery.md#between-plans).

## Acceptance Criteria

Each acceptance criterion is its own H4 heading on the PRD, `#### AC-NN: <scenario title>`, with its own Given, When,
Then block, grouped under H3 topic headings so other pages can link to it. The `AC-NN` in the heading is the identifier;
no tag line is required. The identifier never changes when the text is edited or reordered.

## No Question or Decision Log

A plan keeps no decision log and no answered-questions section. A resolved question or decision is written where it
applies, as a requirement, a design choice with the reason it was chosen, or a step, and nowhere else. An open question
sits on the TRD, with its options and one recommendation, only while it is open.

## Why Four Child Pages

The BRD and PRD separate concerns that are routinely conflated: why the work is worth doing, and what the result must
do. The TRD says how it will be built. Collapsing them produces a document that argues for itself, which nobody can
review. Delivery exists because a plan that cannot be executed step by step has not finished being a plan.
[Plan UI Design](../plan-ui-design.md#the-ui-design-page) says why a plan that creates or materially changes a user
interface adds a fifth.

Learnings sits on the main page, and it is the part most often dropped. Execution always discovers something, such as a
wrong assumption or a tool that does not behave as documented. It is transient by design: see
[Knowledge Capture and Archival](008-knowledge-capture-and-archival.md).

## No Old-Shape Description

No artifact may describe a formal plan as a folder of files in a repository, or name a lifecycle folder for plans. Such
a description contradicts this module. A repository adopting this convention searches its live corpus, including
governance prose, skills, agent definitions, workflows, templates, gates, and root instructions, and corrects each one.

## No Time Estimates

A PP page and a local plan file state no time estimate, and no duration or date as an effort commitment, at any status.
They schedule by dependency, order, and resource instead. An estimate there reads as a commitment the plan system does
not make, and nobody maintains it as the plan changes.

Everywhere else an estimate is permitted and labelled as an estimate: Learnings, evidence, execution status,
conversation, and other documentation. A duration that is a fact about a system, such as a timeout or a rollback
trigger's window, is not an estimate. This is judged in review, because telling an effort estimate from a system
duration needs judgement.
