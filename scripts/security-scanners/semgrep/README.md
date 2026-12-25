# Semgrep Rules

Local rules for the static scan. The scan runs offline: it loads no registry rules, sends no metrics, and skips the
version check, and it fails on any finding.

Each rule is one YAML file in [`rules/`](rules/README.md), named after its id. Its test is one file in
[`tests/`](tests/README.md) with the same name, where `ruleid` marks each line that must match and `ok` marks each line
that must not. `semgrep --test` runs them in the `semgrep-rules-test` gate.

| Rule                                  | Catches                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `js-eval-nonliteral`                  | `eval` of a value that is not a string literal                             |
| `js-new-function-nonliteral`          | `new Function` with a body that is not a string literal                    |
| `js-vm-nonliteral`                    | the `vm` run functions with code that is not a string literal              |
| `js-child-process-nonliteral-command` | `exec` and `execSync` with a command that is not a string literal          |
| `js-shell-true`                       | spawn options with `shell: true`                                           |
| `js-unsafe-deserialization`           | `node-serialize` unserialize, and YAML loaded with a full or unsafe schema |
| `js-world-writable-mode`              | a chmod, mkdir, or options mode whose other-write bit is set               |
| `js-umask-zero`                       | `process.umask` with zero, which masks no permission bits                  |
| `js-hardcoded-secret-assignment`      | a credential-named variable assigned a literal of eight characters or more |
| `js-hardcoded-secret-token`           | the shape of an AWS key, a GitHub token, or a private key block            |

Python has no Semgrep rules: Ruff's `S` rules cover its eval and exec, pickle, unsafe YAML, shell-true, hard-coded
password, and file-permission cases, and they run in the `python-lint` gate.

The scan skips `specs/fixtures/` and the rule test inputs, as `.semgrepignore` at the repository root records.
