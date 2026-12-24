---
description: >-
  Requires the owner to ask before a Project Plan is written, names the one standing request, requires access to be
  proven before execution, and keeps a dated execution record at the top of every Delivery page.
when_to_use: >-
  Use before writing or changing a PP, or when starting, executing, or resuming one.
---

# Authorization and Execution Record

[Back to Project Plan Convention](../plans.md)

## A Plan Is Written Only on Request

A PP, or any page under one, is created or changed only when whoever owns the repository's planning has explicitly
asked. An agent does not suggest one. Nothing else authorizes one:

- the size, risk, or kind of the work;
- an approach designed in conversation;
- a harness planning mode, which produces a proposal for the session; or
- an agent judging that the work would benefit from a plan.

The one standing request is an adopted [Upstream Tool Defects](../../../development/workflow/upstream-tool-defects.md)
standard: it covers a blocking defect's [Bug-Fix Plan](019-bug-fix-plan.md), including its quality gate, execution, and
release, and any other defect's page on the owner's Defects page, or its local file where there is no wiki.

A PP is a commitment someone carries: it is reviewed, executed, and closed, each at the cost of attention. Without a
request, the work proceeds under the repository's ordinary change rules, through a
[lighter tier](001-planning-tiers-and-local-plans.md), or stops and asks.

Authorizing a plan does not authorize executing it. Approving a design and approving the changes it prescribes are
different decisions, made with different information.

## Access Before Execution

Authorizing execution is not holding access. Before the first step, derive the access list from the plan's scope alone,
never a standing checklist, and prove this machine holds each item through its authorized route: repository, branch,
review, merge scope, each secret through its wrapper, claiming nothing more: least privilege, infra secrets only for
infra scope. Never assume access from a machine's name. Record which needs are portable and which are bound to machines
holding a secret. Missing access stops the run, and a machine-bound step waits where the machine lacks it until a
capable one claims it.

The request that authorized a plan also covers the records its execution writes: ticks, results, the Execution Record,
Learnings, and evidence.

## The Execution Record

The Delivery page opens with an `## Execution Record` section, before the declarations the
[Delivery Contract](004-delivery-contract.md) requires and before the first phase. It is a dated, append-only log with a
line for each of these events:

- a phase completed;
- a gate passed or failed;
- a retry established something the first attempt did not; or
- execution changed the plan, such as a reordered step or a revised criterion.

```markdown
## Execution Record

- YYYY-MM-DD: Phase 1 gate passed; `<validation-command>` exited 0.
- YYYY-MM-DD: Step 2.1.1 stopped at the link check; a renamed document left two dead links. Fixed at the source, and the
  check passed on re-run.
```

Each line is written when its event happens. A record reconstructed afterwards states what the author already believed
about the order of events, which is the one thing the record exists to check.

## Why a Separate Record

Ticks and results say what was intended and what eventually held, not what happened in between: the failed gate, the
retry, the change of course. That is what a reader of a finished plan needs most when something later breaks. Learnings
is drained before the plan closes, so this is the one place the order of events survives.

A plan that has not started carries the heading with no lines. A `Done` PP is never edited to add a record it did not
keep.
