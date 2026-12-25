# Security Scanners

The pinned Python tools behind the pull-request gates: the Semgrep static scan, the Ruff linter and formatter, and the
pip-audit dependency audit. Every gate runs them with `uv run --locked --project scripts/security-scanners <tool>`, so
each run uses the versions in `uv.lock`.

| Path                            | Owns                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------- |
| `pyproject.toml`                | the exact tool pins, the Semgrep dependency overrides, and the Ruff configuration     |
| `uv.lock`                       | the locked graph, with hashes; the gates pass `--locked` so a drifted lock fails them |
| [`semgrep/`](semgrep/README.md) | the local Semgrep rules, their tests, and the scan's coverage                         |

Python 3.14.11 comes from `.mise.toml`, and uv 0.13.5 comes from the same file. The virtual environment is `.venv`,
which Git ignores.

Ruff selects every rule. Four are ignored, each for a stated reason: `COM812` and `ISC001` conflict with the formatter,
and `D203` and `D213` contradict `D211` and `D212`, which stay on. Every other finding is fixed in code.

The overrides and the waivers that justify them are in [Security Waivers](../../docs/reference/security-waivers.md).
