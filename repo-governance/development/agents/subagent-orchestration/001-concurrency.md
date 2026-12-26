---
description: >-
  Makes parallel execution the default for independent work, runs it at an adaptive width from one to five that resource
  admission sets, and requires dependencies mapped before dispatch.
when_to_use: >-
  Use when deciding whether to run work serially or in parallel, and how many units may run at once.
---

# Concurrency

## Parallel Unless Dependent

Independent units of work run at the same time. Units are independent when neither needs the other's output and every
input needed to launch them is already known: three unrelated file reads are one turn, not three.

The burden of proof sits with serialization. Running independent work one unit at a time requires naming the reason: a
dependency, a shared output, an ordering that must be byte-identical, a transaction, or a documented correctness
constraint. Compute cost alone is not a dependency.

## Map Dependencies Before Dispatch

Before the first dispatch in a session, the orchestrator reads this width rule and records N, which starts at one: tool
history shows the read preceding the first spawn, and any spawn preceding the read violates this clause. N moves only by
the rule under How N Changes, never by the orchestrator's own judgement. Disposition: unenforced by decision; review
checks the tool history.

The dependency graph is known before anything is dispatched. Planned work takes it from what the
[Delivery Contract](../../../conventions/structure/plans/004-delivery-contract.md) defines, delivery units and phases in
dependency order; unplanned work maps it before its first dispatch. Two units are independent only when neither reads
what the other writes, so a shared output file, a shared branch, or an ordering constraint makes them dependent however
separable they look. Cleanup is the terminal node and depends on every other node, so it can never remove something
still in use.

The graph's independent width decides how much fans out. N limits that width; it never creates it. Splitting a dependent
chain into artificial units to fill idle slots is a defect, and a dependent chain running one unit at a time is correct.

## The Width

At most **N** independent units run at once, whether they are delegated agents or tool calls batched in one turn. The
orchestrator is the `+1`: it does not consume a slot, and it stays active while the N run. When a slot frees and
independent work is waiting, the next unit launches immediately, because N limits the instantaneous count rather than
the batch total.

Ready independent units run concurrently up to N, in any order that respects their dependencies: breadth-first or
depth-first traversal is the executor's choice. Ready units wait only while N is full or resource admission refuses
them; a ready unit that waits while both allow it violates this rule.

The count covers every delegated agent alive in the session, foreground or background, at any depth: an agent that a
delegated agent spawns takes a slot of its own. It binds in every harness whose session can spawn delegated agents,
whatever that harness calls them. Work beyond N waits until a running unit returns; it is never launched over N.

The width bounds token burn and per-minute rate limits. Each concurrent unit spends independently against the same
quota, and overshooting produces retries that cascade until the batch runs slower than it would have serially. A shared
machine limits it too, since other agents and people draw on the same capacity.

### How N Changes

N starts at **1**. It rises by one while the resource-admission tool still has room, and never above **5**. It falls by
one each time admission limits the work, and never below **1**. It keeps adapting for the whole execution. Budget,
runner, or disk pressure that the run reports also lowers N by one.

The signals are the catalog's documented ones only. Room is read from the unguarded `./hippo status` command, per
[Resource-Aware Development](../../workflow/resource-aware-development.md). A limit is a guarded run's exit `124` for
capacity or pressure, per that standard's Outcomes table. N is not set by declaration. A declared maximum for one run
may lower the ceiling of five; it never raises N above five.

## Worktrees and Branches

The executing session holds at most five worktrees or branches at once. Each worktree has one writer, and each is
removed once its unit has landed, per [Integration Path](../../workflow/integration-path.md). More than one worktree per
repository is allowed: writers in separate worktrees of one repository may run concurrently within N. Merges to main,
infrastructure apply and deploys, shared outputs, and transactional work stay serialized. Disposition: unenforced by
decision; review checks the worktree list against the run record.

## Keep the Orchestrator Responsive

Prefer delegated slots for long-running work, and keep the orchestrator free to coordinate. A user who asks a question
mid-batch should not wait behind the orchestrator's own long task. Like everything else here, this preference is bounded
by the dependency graph: only independent work moves to a slot.
