---
description: >-
  Records which stack packs this repository adopted, the decisions their standards leave open, and every deviation with
  its reason.
when_to_use: >-
  Use when working in a project here, adopting or retiring a stack pack, or changing a recorded stack decision.
---

# Repository Adapter

This document owns the `extensions.software-development` inventory in the
[repository configuration file](../../../../repo-config.yml). The inventory lists one project, `ose-rules`, with the
four language packs below. Its tooling, not its runtime, uses them: the repository ships no product code.

## Adopted Packs

| Pack         | Status  | Reason                                                                                                                               |
| ------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `javascript` | adapted | Authored `.mjs` and `.js` gate scripts and extensions; checked with the TypeScript compiler. Deviations below.                       |
| `typescript` | adapted | Four authored `.ts` files, one of them a type declaration for the Semgrep rule inputs. Deviations below.                             |
| `python`     | adapted | Two tracked scripts and the pinned tools that lint, format, and audit. Deviations below.                                             |
| `shell`      | adapted | Every tracked shell file: thin wrappers, Git hooks, and the pinned-tool bootstrap wrappers; gate logic is Node.js. Deviations below. |

## Adopter Decisions

Each row names the standard or skill whose decision it records. A row marked **Deviation** departs from that standard,
and its reason is stated in the same row.

| Source standard or skill       | Decision            | Choice                                                                                                                                                                                                                                                                      | Reason                                                                                                                                     |
| ------------------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `javascript-standards.md`      | check scope         | project-wide `checkJs` over the `tsconfig.json` include paths                                                                                                                                                                                                               | every tracked JavaScript and TypeScript file lies inside those paths                                                                       |
| `javascript-standards.md`      | test runner         | the runtime's built-in runner, `node --test`                                                                                                                                                                                                                                | no dependency to pin                                                                                                                       |
| `javascript-standards.md`      | coverage            | `c8` fails below 99% lines, branches, functions, and statements over every authored file under `scripts/` (`.c8rc.json`). **Deviation:** the measured run includes tests that start scripts as child processes, and the harness plugins outside `scripts/` are not measured | Node.js marks its built-in coverage experimental; the gate scripts act on processes and temporary trees                                    |
| `javascript-standards.md`      | `test:quick`        | **Deviation:** `typecheck`, `lint`, `test:unit`; no `test:behaviour:coverage`                                                                                                                                                                                               | the repository holds no behaviour specifications, so the step has nothing to check                                                         |
| `javascript-standards.md`      | hermetic tests      | **Deviation:** the restricted-import override is not configured                                                                                                                                                                                                             | the tests run the gate scripts as child processes over temporary trees, so they are integration tests                                      |
| `typescript-standards.md`      | compiler options    | **Deviation:** `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, and `noUnusedParameters` are not set                                                                                                                                                    | no reason is recorded in `tsconfig.json`; oxlint runs `consistent-return`, `no-fallthrough`, and `no-unused-vars` at error for `.ts` files |
| `typescript-standards.md`      | type naming         | **Deviation:** `PascalCase` names for types and interfaces are not linted                                                                                                                                                                                                   | oxlint has no naming-convention rule, as `.oxlintrc.json` notes; review applies the rule                                                   |
| `python-standards.md`          | type check          | **Deviation:** Pyright is not run                                                                                                                                                                                                                                           | the Python code is tooling: two scripts, and the gates pin Ruff, Semgrep, and pip-audit                                                    |
| `python-standards.md`          | expected failures   | exceptions, with the top-level script exiting non-zero                                                                                                                                                                                                                      | the standard library's idiom; the retirement script raises and exits                                                                       |
| `python-standards.md`          | boundary validation | the standard library, with no validation package                                                                                                                                                                                                                            | no Python dependency beyond the pinned tools                                                                                               |
| `python-standards.md`          | tests and coverage  | **Deviation:** the standard library's `unittest`, run as a script; `coverage.py` fails below 99% branch coverage of the retirement script                                                                                                                                   | `unittest` needs no runner package                                                                                                         |
| `python-standards.md`          | hermetic tests      | **Deviation:** `TID251` banned-API list is not configured                                                                                                                                                                                                                   | the test runs the script in a temporary tree, so it is an integration test under the standard's own rule                                   |
| `shell-standards.md`           | test tool           | the repository's main test stack, `node --test`                                                                                                                                                                                                                             | no shell test files remain; a test starts each wrapper it covers as a child process                                                        |
| `shell-standards.md`           | script size         | **Deviation:** `hippo`, `rhino`, and `ferret` keep their download-and-verify logic in shell                                                                                                                                                                                 | they install a pinned tool before any other runtime is assured, and an adopter without Node.js uses them                                   |
| `shell-standards.md`           | static analysis     | ShellCheck at style severity with every optional check, stricter than the warning threshold                                                                                                                                                                                 | a finding of any severity blocks, so none is hidden by default                                                                             |
| `shell-standards.md`           | coverage            | none, as the standard requires                                                                                                                                                                                                                                              | available instruments report shell unreliably                                                                                              |
| Toolchain pin (Python tooling) | release choice      | a newer release than the first one planned, clear of an advisory                                                                                                                                                                                                            | see Toolchain Pins in [Security Waivers](../../../../docs/reference/security-waivers.md)                                                   |
| Toolchain pin (CPython)        | waiver              | pinned under the security waiver path                                                                                                                                                                                                                                       | see Waiver: CPython in [Security Waivers](../../../../docs/reference/security-waivers.md)                                                  |

## Project Applicability

- [`ose-rules`](../../../../README.md): the whole repository, listed in the inventory with kind `tooling`.

## Version Sources

- `javascript`, `typescript`: `.mise.toml` (Node.js, pnpm), `package.json` (pnpm, TypeScript), `pnpm-workspace.yaml`
  (overrides).
- `python`: `.mise.toml` (Python, uv), `scripts/security-scanners/pyproject.toml`, and
  `scripts/security-scanners/uv.lock`.
- `shell`: `.mise.toml` (ShellCheck, shfmt) and `.github/workflows/pr-quality-gate.yml` (the CI downloads).
