---
description: >-
  Defines the Delivery page: phases and steps with entry criteria, invariants, and exit criteria; waves that only group
  steps; a few checkpoints per step; agents doing every checkpoint; owner actions gathered into two sittings; and what a
  cold executor needs to resume.
when_to_use: >-
  Use when writing or reviewing a Delivery page or a local plan file, or when deciding whether a checkpoint may wait for
  a person.
---

# Delivery Contract

[Back to Project Plan Convention](../plans.md)

The Delivery page is the executable part of a plan. Everything else describes intent; this is the part someone works
through.

## Phases, Waves, and Steps

- A **phase** reaches one outcome. It states **Entry criteria**, **Invariants**, and **Exit criteria**, each a tickable
  box.
- A **wave** only groups the steps of one phase that do not depend on each other. It carries no criteria. Steps in one
  wave may run in parallel, but never two writers in one worktree.
- A **step** is one delivery unit, numbered `Phase.Wave.Step`, such as `2.1.3`. It states its own Entry criteria,
  Invariants, and Exit criteria, its `Depends on` steps, its worktree or checkout, and its **Checkpoints**.

A step starts when its entry criteria hold, including its `Depends on` steps being done. A phase gate checks its own
phase and never blocks a later phase as a whole. The diagram of the steps follows
[Execution Graph and Worktrees](015-execution-graph-and-worktrees.md).

## Criteria

Entry criteria say what must hold before the work starts. Invariants say what must stay true throughout; those common to
every step are written once at the top of the page. Exit criteria are the pass or fail checks that say a phase or step
is done, naming the acceptance criteria they prove. A step is done when its checkpoints are ticked with proof, its
invariants hold, and its exit criteria pass.

## Checkpoints

A step's checkpoints are the milestones it passes, in order, typically three to six. Each names what must be true once
it is passed, and its proof. A checkpoint is not one box per command: the executor derives the actions from the TRD.
Safety orderings, such as backing up before a delete, stay as checkpoints or invariants.

## Deterministic and Executable

**Deterministic proof.** Every checkpoint's proof is a command with its expected exit status or output, or a file whose
presence or content a command tests. "Holds on read", "looks right", and "satisfy review" are not proofs. A
behaviour-changing checkpoint records its test failing for the expected reason before it records it passing.

**Execution-tier executable.** An agent at the `execution` tier can pass every checkpoint from the plan's own pages,
without other context or a policy choice.

## Agents Do Every Checkpoint

An agent does every checkpoint, and a checkpoint carries no executor label, except `Owner action` on one only the owner
can do, placed as [Owner Sittings](#owner-sittings) says. Where a person's approval might otherwise be asked, the plan
names a safety step instead:

- **Archive before delete:** tag or copy the object, delete it, and record why.
- **Save, apply, read back, restore on failure:** for settings and protection rules.
- **Check mode, backup, and rollback:** for hosts and deployments.
- **An independent reviewer agent:** where a review is needed.

The executor stops for the owner only in the cases
[Executor Authority](../../../development/agents/planning-capabilities/004-executor-authority.md) lists. A safety step
never replaces a repository's own security convention, leak review, waiting period, or branch protection.

Where the outcome is genuinely uncertain, the checkpoint names a bounded attempt with a predeclared fallback: what is
tried, how many attempts, and what happens at the ceiling, decided when the plan is written.

## Owner Sittings

A plan gathers its human steps into two owner sittings, one in its first step and one at the end, and no step between
them waits for the owner, unless the plan says why an owner action cannot move. The Delivery page lists both in one
table before its phases. [Owner Sittings](021-owner-sittings.md) holds the rule.

## Structure

Before its phases, the Delivery page declares the **execution checkout**, the **delivery units** (each with one owner,
one testable outcome, and one rollback), **pause safety**, and the owner sittings table. Phases follow in dependency
order. Closing checkpoints sit after every substantive phase, because a plan can be finished without being closed.

## Single Progress Surface

While a plan executes, the Delivery page is the only written progress record; for a local plan, its own file is. A
harness task list tracks session state and vanishes with it. No scratch location carries a second copy of the checklist,
its ticks, or its status: two written records drift apart, and nothing decides which was true.

## Cold-Executor Resumability

The test is whether an executor with no memory of the plan can open the page and know what to do next. That means
recording results, not only ticks: each passed checkpoint carries enough of what it produced, changed, and surprised to
be audited later without re-running it.
