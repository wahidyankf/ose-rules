---
description: >-
  Indexes the structure conventions: how files, directories, and multi-document sets are shaped and named, how
  governance and plans are organized, and how repositories relate.
when_to_use: >-
  Use when naming a file, laying out a directory or repository, splitting a document, or shaping a plan.
---

# Structure Conventions

Structure conventions answer where something goes and what it is called, so a reader, human or agent, can predict a path
before opening it and a validator can check that prediction mechanically.

| Convention                                                  | Governs                                                                                  |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [Artifact Metadata](artifact-metadata.md)                   | frontmatter every governed artifact family carries                                       |
| [File Naming](file-naming.md)                               | naming files and directories, and splitting a document                                   |
| [Repository Configuration](repository-configuration.md)     | what a repository is and what must pass before a change lands                            |
| [Project Plan](plans.md)                                    | the plan system: planning tiers, pages, delivery, and closing                            |
| [Plan Specification Changes](plan-specification-changes.md) | a plan's specification and architecture delta                                            |
| [Plan Migrations](plan-migrations.md)                       | preserving data and structure through a planned transition                               |
| [Plan UI Design](plan-ui-design.md)                         | a plan's interface exploration, assets, UI Design page, and device proof                 |
| [Capability Naming](capability-naming.md)                   | the scope-first grammar for agent and workflow names                                     |
| [CI Workflow File Naming](ci-workflow-file-naming.md)       | deriving a CI workflow's filename from its declared name                                 |
| [Command-Line Interface](command-line-interface.md)         | exit vocabulary, streams, and output a tool owes callers                                 |
| [Coordination Repository](coordination-repository.md)       | routing work to owning repositories without transferring ownership                       |
| [Design Documents](design-documents.md)                     | design-document views, System Landscapes, and updating them before a plan closes         |
| [Directory Indexes](directory-indexes.md)                   | the README index of every indexed directory                                              |
| [Document Word Budget](document-word-budget.md)             | the instruction and governance document word ceiling, and repair                         |
| [Documentation Architecture](documentation-architecture.md) | where documentation lives and the one mode each page serves                              |
| [Governance Layers](governance-layers.md)                   | what each governance level answers and which wins a conflict                             |
| [JavaScript Toolchain](javascript-toolchain.md)             | one pnpm, mise, oxlint, and oxfmt toolchain and the checks that hold it                  |
| [Licensing](licensing.md)                                   | the root licensing model, exceptions, and dependency-license decisions                   |
| [Local Agent Context](local-agent-context.md)               | one machine's places and dispatch targets, ignored and read through a listing            |
| [Local Configuration](local-configuration.md)               | what an ignored per-person override may change                                           |
| [Monorepo Layout](monorepo-layout.md)                       | dependency direction and project boundaries inside a monorepo                            |
| [Principle Traceability](principle-traceability.md)         | how each rule traces to the principles it implements                                     |
| [Project READMEs](project-readmes.md)                       | what a project's root README covers and leaves to its specification                      |
| [Related Repositories](related-repositories.md)             | parity, consumption, and knowledge-sharing relationships                                 |
| [Repository Types](repository-types.md)                     | command center, rule source, and satellite repository, and which rules win               |
| [Specification Tree](specification-tree.md)                 | one specification corpus per logical owner, fully specified for Gherkin, C4, and OpenAPI |
| [Stack Packs](stack-packs.md)                               | stack standard and skill paths, stack IDs, the inventory, and the repository adapter     |
| [Temporary Files](temporary-files.md)                       | where scratch files and reports go, and their naming and writing                         |
| [Value Homes](value-homes.md)                               | whether a value is committed, machine-local, or from the environment                     |
| [Workflow Pattern](workflow-pattern.md)                     | the contract, steps, checkpoints, and composition of a workflow document                 |

## Directory Map

- [Artifact Metadata](artifact-metadata.md)
- [Artifact Metadata Modules](artifact-metadata/README.md) — schemas by path, shared value rules, portable tiers and
  capabilities
- [File Naming](file-naming.md)
- [File Naming Modules](file-naming/README.md) — portable characters, dated and numbered names, and source filenames
- [Repository Configuration](repository-configuration.md)
- [Repository Configuration Modules](repository-configuration/README.md) — top-level schema, gate entries, surfaces and
  mutation, governance categories
- [Project Plan Convention](plans.md)
- [Project Plan Convention Modules](plans/README.md) — the modules, from planning tiers and pages to the bug-fix plan
- [Plan Specification Changes](plan-specification-changes.md)
- [Plan Migrations](plan-migrations.md)
- [Plan Migrations Modules](plan-migrations/README.md) — source inventory and contracts, transition, and recovery
- [Plan UI Design](plan-ui-design.md)
- [Plan UI Design Modules](plan-ui-design/README.md) — interface assets, observations, and enforcement
- [Capability Naming](capability-naming.md)
- [CI Workflow File Naming](ci-workflow-file-naming.md)
- [Command-Line Interface](command-line-interface.md)
- [Command-Line Interface Modules](command-line-interface-details/README.md) — the seven interface modules
- [Coordination Repository](coordination-repository.md)
- [Design Documents](design-documents.md)
- [Directory Indexes](directory-indexes.md)
- [Document Word Budget](document-word-budget.md)
- [Documentation Architecture](documentation-architecture.md)
- [Governance Layers](governance-layers.md)
- [JavaScript Toolchain](javascript-toolchain.md)
- [JavaScript Toolchain Modules](javascript-toolchain/README.md) — the ordered rules of the toolchain
- [Licensing](licensing.md)
- [Licensing Modules](licensing/README.md) — the repository licensing model and dependency-license decisions
- [Local Agent Context](local-agent-context.md)
- [Local Configuration](local-configuration.md)
- [Monorepo Layout](monorepo-layout.md)
- [Principle Traceability](principle-traceability.md)
- [Project READMEs](project-readmes.md)
- [Related Repositories](related-repositories.md)
- [Repository Types](repository-types.md)
- [Specification Tree](specification-tree.md)
- [Stack Packs](stack-packs.md)
- [Stack Packs Modules](stack-packs/README.md) — the repository adapter template and inventory extension
- [Temporary Files](temporary-files.md)
- [Value Homes](value-homes.md)
- [Workflow Pattern](workflow-pattern.md)
- [Workflow Pattern Modules](workflow-pattern/README.md) — document contract, steps and state, checkpoints, composition,
  and execution
