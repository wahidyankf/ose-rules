---
description: >-
  Bars coding agents from directly connecting to, querying, inspecting, or changing production data stores, and limits
  their production output to query text a human reviews and runs.
when_to_use: >-
  Use when an agent needs data from a deployed system, when configuring agent permissions or database tools, or when
  handing a production query to a person.
---

# Production Data Access

An agent never connects to, queries, inspects, or changes a production database or other production data store directly:
not by a direct connection, a client command-line tool, an object-relational mapper, a script, or a database tool
exposed over the Model Context Protocol, and not for a read-only query. Production is the one place where a mistaken
command harms real people and cannot be undone, and a read can leak what a person never meant to share.

## What an Agent May Hand Over

For production, the only permitted agent output is the query or command text, plus one line saying what it does and what
result to paste back. A human reviews the text and runs it manually. The agent continues from the pasted result, never
from a connection of its own.

## What Counts as Production

A data store is production when it serves real users or real business operations, or holds their data. A copy, replica,
backup, or export of production data is production data, wherever it sits. When it is unclear whether a store is
production, treat it as production.

Local, test, and agent-created ephemeral databases are not production. An ephemeral database holds only synthetic data
the agent created for the task, under [Test Data Isolation](../../development/quality/testing/test-data-isolation.md).

## Not Covered

This rule limits only an agent's direct access to a production database or data store. It does not cover release or
deploy tooling the user has authorized (including its migration and convergence steps), health, readiness, and revision
probes, or local data such as a vault, local files, and local, test, and agent-created ephemeral databases.

## Connection Is the Violation

The rule is about the connection, not the statement. Opening a session, a tunnel, or a client to a production store is
already a violation, even if the statement is a read, returns nothing, or is rolled back. An agent-run script or tool
call that itself opens a connection to production is the same connection, so it counts.

Credentials follow [Agent Environment-File Access](agent-env-file-access.md) and
[Private-Key and Secret Access](private-key-and-secret-access.md). An agent that finds a production connection string
does not use it.

## Obligations

1. An agent must not directly connect to, query, inspect, or change a production data store, including with a read-only
   query.
2. For production, the agent must output only the query or command text, one line saying what it does, and one line
   saying what result to paste back.
3. The agent must wait for the human to run the text and paste the result before it continues.
4. When it is unclear whether a store is production, the agent must treat it as production.

## Observations

- Followed: the transcript shows query text handed to the human and no connection.
- Violated: any agent-run command or tool call that opens a direct connection to a production store, whether a client,
  an object-relational mapper, a script, or a database tool.
- Followed: a run against a local, test, or agent-created ephemeral database.
- Followed: a release or deploy the user authorized, or a health probe, run without the agent opening its own
  connection.
- Violated: a query run against a replica or restored backup of production data.

## Enforcement

Unenforced by decision. No mechanical check can prove an agent never opened a connection, or decide which store is
production. Review reads the transcript against the observations above. An adopter should also remove production
credentials and network routes from every agent's environment, so the rule does not rest on attention alone.

## Related

- [Test Data Isolation](../../development/quality/testing/test-data-isolation.md)
- [Security Conventions](README.md)
