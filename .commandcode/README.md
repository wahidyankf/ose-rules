# Native Repository Binding

The profile in [`repo-config.yml`](../repo-config.yml) selects native leaf agents. Their generated adapters import the
authoritative definitions in [`agents/`](../agents/README.md); change those sources or the profile and regenerate with
`./rhino harness adapters generate`. The adapters and their catalog are machine-local under `.commandcode/agents/`,
which Git ignores. `./rhino harness adapters validate` checks the committed families and refuses a tracked adapter.

## Contents

- [Settings](settings.json) — One repository policy endpoint and one session-start command that generates this machine's
  adapters. Command Code runs project hooks only in a trusted project.
- [Hooks](hooks/README.md) — Native policy transport and synthetic selector regression.

Repository policy remains local; personal approval defaults and FERRET capture belong to global configuration. Source
settings alone do not prove installed CLI discovery or live execution.
