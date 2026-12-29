---
description: >-
  Holds the page-questions table of the plan-creating-project-plans skill, kept apart so the definition fits its word
  budget.
when_to_use: >-
  Use when deciding what each page of a Project Plan must answer.
---

# Each Page Answers Its Own Question

Split from [plan-creating-project-plans](../SKILL.md), which links this section, per
[Document Word Budget](../../../../repo-governance/conventions/structure/document-word-budget.md).

## Each Page Answers Its Own Question

| Page             | Answers                                 | Fails by                                    |
| ---------------- | --------------------------------------- | ------------------------------------------- |
| main page        | what is this and where does it stand    | duplicating its child pages                 |
| BRD              | why is this worth doing                 | describing the solution instead of the need |
| PRD              | what must be true when it is done       | listing tasks instead of testable outcomes  |
| UI Design        | what will the user meet, and why        | saying how it is built                      |
| TRD              | how will it be built                    | re-arguing whether it should be             |
| supporting page  | one topic too large for its parent page | restating the parent                        |
| Delivery         | what do I do, in what order             | describing intentions rather than actions   |
| Learnings (main) | what did executing it teach             | being written at the end from memory        |

A page that answers someone else's question is the most common defect, and it is invisible while writing: each paragraph
feels relevant. The check is to read each page alone and ask whether it still makes sense.

No page records a check of the plan: write no "Quality gate" section, gate verdict, count of findings or cycles, or
audited page revision on any page, per
[Check Records](../../../../repo-governance/conventions/structure/plans/022-check-records.md). The gate's ledger holds
them.
