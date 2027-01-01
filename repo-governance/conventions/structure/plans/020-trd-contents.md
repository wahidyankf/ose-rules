---
description: >-
  Requires the TRD to state a changed database schema with its diagram, each changed API or command, each state machine,
  and the failure behaviour of each link, process, and machine, wherever the plan's result has one.
when_to_use: >-
  Use when a plan changes a database schema, an API, a command-line command, or a lifecycle, or when its result has a
  process, a machine, or a network link.
---

# TRD Contents

[Back to Project Plan Convention](../plans.md)

Four parts of a design go on the TRD, or on a TRD supporting page. A plan whose result has none of one says nothing
about it.

## Database Schema

A formal plan whose work creates or changes a database schema states that schema: every table it adds or changes with
its columns, keys, and constraints, and an entity relationship diagram drawn as a Mermaid `erDiagram`.

- **Followed:** the TRD lists each added or changed table with its columns, keys, and constraints, and carries the
  diagram.
- **Violated:** the plan adds or changes a table and the TRD names only the engine, describes the data in prose alone,
  lists the table without its columns, keys, and constraints, or omits the diagram.

A schema left to the executor is decided mid-execution, with less context, and cannot be reviewed before it is built.

## Interfaces

A formal plan that adds, renames, removes, or changes an API (an endpoint, a channel or event, an agent tool) or a
command-line command or flag lists each such change, and a step that changes one during execution updates that page in
the same change.

- **Followed:** every interface the plan adds, renames, removes, or changes (API, channel, event, agent tool, command,
  flag) is on that page.
- **Violated:** an interface the plan adds, renames, removes, or changes is missing from that page, or an endpoint or
  command exists that the TRD does not list.

An interface is a contract with its callers; a change that is not written down is found by the caller when it breaks.

## State Machines

A formal plan whose result has things with a lifecycle states each state machine: its states, and for each transition
the event that causes it, any guard, and who or what may cause it. A state machine with more than two states is also
drawn as a Mermaid `stateDiagram-v2`.

- **Followed:** every state column or status field of the plan's data model and every status the interface shows has its
  states and transitions on that page.
- **Violated:** a status exists in the schema, an API, or a screen with no stated transitions, states are named only
  inside prose, or a state machine with more than two states has no `stateDiagram-v2`.

States left implicit are decided differently by the server, the client, and the tests.

## Failure Behaviour

A formal plan whose result has a process, a machine, or a network link states what happens when each one fails: who
notices, within what time, what is lost, and how the work goes on. The rule holds whether or not the plan draws an
architecture diagram.

- **Followed:** every link, process, and machine of the plan's result has a row.
- **Violated:** the plan names timeouts or retries only inside prose, or a link, a process, or a machine of the result
  has no stated failure behaviour.

Recovery that is not designed is discovered in production.

## Enforcement

All four are unenforced by decision: no check in this catalog reads a wiki. The
[plan quality gate](../../../workflows/quality/plan-quality-gate.md) checks them together: a schema, an interface, a
status, or a failure behaviour that the plan's result has and the TRD does not state is a blocking finding, rated
`HIGH`. The [Execution Check](../../../workflows/plan/plan-execution-check.md) reports an interface in the result that
the TRD does not list.
