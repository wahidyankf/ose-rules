---
description: >-
  Gives every repository exactly one of three types, command center, rule source, or satellite repository, with the test
  for each, what each holds for coding agents, and which rules win when a command center works on a target repository.
when_to_use: >-
  Use when classifying a repository, deciding where a rule, skill, or agent for it belongs, converting a repository to a
  satellite, or when a command center's rules meet a target repository's instructions.
---

# Repository Types

Each repository has exactly one type: command center, rule source, or satellite repository. The type decides where its
agent rules live; its gates always stay with its code. The list of a group's repositories records each one's type.

Reason: rules and agent setup kept in a few places stay correct, while a copy in every repository drifts.

## The Test

Ask in this order and stop at the first yes.

| Ask                                                                            | Type                 |
| ------------------------------------------------------------------------------ | -------------------- |
| Is its product the shared rules and skills that other repositories copy?       | rule source          |
| Does it run operations on machines, environments, or secrets, for any project? | command center       |
| Neither                                                                        | satellite repository |

A repository's own continuous-integration release or deploy pipeline, using secrets the CI platform keeps, is not
running operations. A satellite repository may keep production data and secrets on its own machine while a command
center runs its operations.

## Command Center and Rule Source

Both keep full governance of their own, with their skills, agents, and workflows. A command center also:

- binds every harness it supports from one canonical source for each rule, skill, and agent;
- takes shared rules from the rule source by explicit copy, and records each deviation with its reason. Nothing syncs
  automatically.

## Satellite Repository

- **What stays:** the code, the README, documents, specifications, and the gates: hooks, CI with its own release and
  deploy pipelines, lint and test configuration, and the gate declaration.
- **What moves to command centers:** repository governance, skills, agents, workflows, and planning rules, including
  those only this project uses.
- **Operations and data:** a command center runs its deploys, backups, and restarts. Production data and secrets stay on
  the machine that holds them.
- **Agent file:** one canonical root instruction file beside the README, of at most 1,000 words. It says what the
  repository is, how to build and test it, and which safety rules must never be broken. It binds alone, so it is kept up
  to date and points at nothing that moved out.
- **Nothing else for harnesses:** no harness-specific instruction file and no harness folders. A file the repository
  ships as part of its product stays.
- **Protection:** removing harness folders removes their guard hooks. A command center's global configuration guards
  agents working from it; Git hooks and CI leak scans guard every other session and contributor. A public satellite
  repository's semantic leak review runs from a command center, and an agent in that repository runs it there before
  every push, per [PR Leak Review](../../workflows/quality/pr-leak-review.md).

A session may start inside a satellite repository and do any work there; only its agent file and gates bind it. A
command center's rules, such as planning, apply only when the work runs from that command center. Where another document
says a repository copies, adopts, or records a rule or a stack pack, a satellite repository's copy lives in the command
centers that work on it.

## Which Rules Win

A command center works on a target repository, which may be of any type. The clash rule has two halves, and both bind:

1. When the command center's rules and the target repository's own instructions clash, **the target repository wins**.
2. Where the target repository is silent, **the rules of the command center the work runs from apply**.

Reason: the repository being changed knows its own constraints, and silence must not mean that no rule applies.

## What an Adopter Records

Each repository's type, the harnesses its command centers support, and which command center runs each satellite
repository's operations.

## Enforcement

Unenforced by decision in this catalog: a repository's type and which rule wins are judgements that review reads. An
adopter may gate the mechanical part, a satellite repository's tracked paths and agent-file word count.

## Principles

This convention implements [One Source Per Fact](../../principles/one-source-per-fact.md), because shared rules live in
few places, and [Explicit Over Implicit](../../principles/explicit-over-implicit.md), because every repository's type
and the winner of a rule clash are stated.
