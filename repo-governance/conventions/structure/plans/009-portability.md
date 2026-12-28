---
description: >-
  Requires the plan system to be adoptable by any repository on its own, with no private detail as a dependency, and
  defines when a change has landed under the delivery mode the adopter records.
when_to_use: >-
  Use when adopting the plan system, when checking that a change to it has not introduced an external dependency, or
  when a rule must say that a change has landed.
---

# Portability

[Back to Project Plan Convention](../plans.md)

This specification is complete on its own. A repository that has read it can run the whole plan lifecycle with a wiki of
its own choosing and no access to any other repository, service, or index.

## No External Dependencies

The plan system must not require:

- a coordinating or control-plane repository;
- a plan index, registry, or ledger held anywhere but the adopter's own wiki;
- a particular wiki product or wiki tool;
- naming any particular repository, organization, group, or team;
- a maintainer's absolute path, machine, or account;
- an internal host, address, network, or topology; or
- a private artifact, convention, or process a reader cannot see.

A rule that cannot be stated without one of those is not portable, and it belongs to the repository that needs it.

Examples and placeholders are semantic: `<slug>`, `<scope>-PP-<year>-<number>`, `YYYY-MM-DD`. They stand for a shape,
and a reader substitutes their own.

## Adopter Records

An adopter records once: the wiki and the tool agents read and write it with, its collection, category, and project
codes and their registry page, whether a PP may carry host names or private addresses, and the delivery-grammar choices
of [Phase Boundaries and Delivery Choices](011-phase-boundaries-and-delivery-choices.md). An adopter with no wiki uses
the first two [planning tiers](001-planning-tiers-and-local-plans.md) only, and records that.

## Delivery Mode Is the Adopter's

The plan system says nothing about how changes reach a repository's main line. Pull requests, direct
[landings](#what-landed-means), and local-only landings in a repository with no remote are equally compatible, because
the Delivery page declares its execution checkout and delivery units rather than assuming them. A repository with
delivery constraints of its own records them as its own artifact and applies them alongside this convention.

## What Landed Means

A change has **landed** when it has reached the adopter's integration target in the form the adopter records: merged
through a pull request, committed on the trunk, or present on the trunk's working copy, committed or not.

- The adopter **must** record that definition once, and every other statement of landing refers to it.
- Where changes arrive through pull requests, landed means merged.
- Catalog text **must not** assume a commit beyond what landing requires.
- Evidence and a gate's subject name the revision with any uncommitted paths, plus the commit identifier when one
  exists, and terminal and closing steps say land.
- A check accepts work that landed uncommitted wherever the adopter's definition allows it. An ancestry or tip check
  applies only where the adopter integrates through branches or pull requests.

No gate checks this: whether a sentence needs a commit or only a landing is a judgement, so a rules review owns it.

## Deviation Is Allowed, Silence Is Not

An adopting repository may diverge, by its owner's decision. What it may not do is diverge invisibly. No author or
executor records a divergence to avoid the work of meeting a block, per
[Standards Bind in Full](../../../principles/standards-bind-in-full.md). For each block of this specification, it
records exactly one of:

| Status                      | Means                                                                 |
| --------------------------- | --------------------------------------------------------------------- |
| adopted                     | applied as written                                                    |
| adapted, with reason        | applied in a different form, and here is why                          |
| not applicable, with reason | this repository's characteristics make it irrelevant, and here is why |

A reason is required for the latter two, and "we do it differently" is not one. An absent or incomplete row is itself a
finding.
