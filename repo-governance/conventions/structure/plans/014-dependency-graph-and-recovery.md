---
description: >-
  Fixes what makes one unit of plan work depend on another, within a plan and between plans, orders cleanup last, and
  gives every conditional recovery checkpoint a trigger, owner, procedure, proof, and terminal disposition.
when_to_use: >-
  Use when writing the Depends on lines of a Delivery page, declaring a dependency between plans, or closing a rollback
  checkpoint.
---

# Dependency Graph and Recovery

[Back to Project Plan Convention](../plans.md)

## Sequence Is Not Dependency

Order on the page is only partly load-bearing. The Delivery page therefore states each step's `Depends on` line: steps
with no edge between them may run concurrently, and dependent ones run in sequence. The one diagram that draws those
edges is fixed by [Execution Graph and Worktrees](015-execution-graph-and-worktrees.md), and the concurrency width and
worktree limits by [Concurrency](../../../development/agents/subagent-orchestration/001-concurrency.md).

Without the lines, dependencies are inferred from position. The executor then serializes work that never needed to wait,
or runs concurrently work that did.

Two steps are independent only when neither reads what the other writes. A shared output file, a shared branch, or a
shared ordering constraint makes them dependent, however separable they look.

Where a plan coordinates several repositories, the graph carries sequencing and dependency order only;
[Delivery Seams and Ownership](../../../development/agents/planning-capabilities/005-delivery-seams-and-ownership.md)
fixes what never crosses that boundary.

## Cleanup Is Terminal

Cleanup comes after every delivery step, so it cannot remove a worktree, branch, or artifact an in-flight unit needs.
Keep the worktree and the local and remote task branches until every unit that uses them has landed.

Before the plan is set to `Done`, execution review verifies the substantive requirements and the cleanup due by then.
Record later cleanup on the Delivery page as `pending`, never `met`; it does not block closing. After final delivery
lands, remove the checkout, branches, and other eligible outputs, and record the observed cleanup and its proof. The
task is not complete until that proof is recorded.

## A Reference Belongs to the Unit That Makes It Resolvable

A cross-reference is a read: a link to a document, a configuration key naming a surface, an adapter naming a driver.
Written in an earlier delivery unit than its target, it creates a backwards edge that no merge conflict reveals. It
surfaces instead as a failing gate on a change that is internally correct, because a validator reads the declaration
literally and finds its target absent.

Name the target in prose now, and add the reference in the unit that creates the target. Never add an exemption to let
an early reference pass.

## Between Plans

A plan declares its dependencies on its main page as `Depends-on: <PP id>, ...`, naming open plans only. A dependency is
satisfied only when that PP is `Status: Done`, or runs earlier in the same scheduled pass. Execution starts only once
every declared dependency is satisfied; otherwise it stops and names the unmet one. A missing line reads as no
dependencies. No separate plan-order index is kept: these lines are the order.

A temporary production-disabled feature flag is a parallelism tool: behaviour incomplete for users lands as
complete-and-inert code, so producers and consumers proceed concurrently instead of serializing on the finished surface.
Both paths are tested, and rollout, rollback, and removal are recorded; the flag is removed once the behaviour is
complete. A flag never substitutes for a declared dependency. A join plan declares several dependencies and owns turning
their flags off, as a delivery unit of its own. Flags keep parallel landings deploy-ready on a trunk; see
[Integration Path](../../../development/workflow/integration-path.md).

## Conditional Recovery

A recovery or rollback checkpoint runs only if something goes wrong, so it cannot be resolved like an ordinary one. Each
names:

| Element        | Holds                                           |
| -------------- | ----------------------------------------------- |
| trigger        | the observable condition that activates it      |
| decision owner | who judges that the trigger has fired           |
| procedure      | the exact steps, written before they are needed |
| proof          | what shows the recovery restored a known state  |

The agent still passes the checkpoint, per
[Executor Authority](../../../development/agents/planning-capabilities/004-executor-authority.md).

It stays dormant until its trigger fires. At reconciliation it closes with one terminal disposition: executed, with its
proof; or `Not triggered`, with the evidence that the trigger stayed false.

```markdown
- [ ] Roll back the importer release. Trigger: error rate above the declared ceiling for ten minutes. Owner: release
      owner. Procedure: `<rollback-procedure-path>`. Proof: the previous version serving traffic.
  > Not triggered, YYYY-MM-DD: the error rate stayed below the ceiling for the whole observation window;
  > `<metrics-evidence-path>`.
```

The disposition closes the checkpoint, not the checkbox. One with no disposition is ambiguous: skipped, forgotten, and
never needed look identical. A bare tick is worse, because it claims a recovery ran when it did not.

An adopter can check, in its own plan gate, that every recovery checkpoint carries a disposition when the plan closes.
Whether a reference resolves depends on the main line when its unit lands, so no plan-time check can decide it.
