# Public Safety

This repository is published, so everything it emits — file contents, file names, commit messages, branch names, tags,
release notes — is outbound material. This directory is the gate that screens all of it, and it is the first gate to run
on every surface that has one.

Two Node entries and the set they read, deliberately separate:

| File                      | Owns                                                                |
| ------------------------- | ------------------------------------------------------------------- |
| `check-public-safety.mjs` | what is outbound at a given surface                                 |
| `outbound-preflight.mjs`  | whether any of it is prohibited                                     |
| `shape-terms.txt`         | the generic private-metadata shapes screened for, alongside secrets |

The split is what lets the leaf be tested with synthetic inputs and no repository at all, and it is why the leaf never
runs `git`.

## The Gate

```bash
RHINO_GATE_SURFACE=<commit-msg|pre-commit|pre-push|pull-request|main> node scripts/check-public-safety.mjs
```

Hooks and the gate registry run it through `scripts/run-node.sh`, which finds a Node binary on a host whose PATH has
none; a missing Node exits 1, so the gate still blocks rather than passing unscanned.

The surface arrives in the environment and nowhere else. A missing or unknown value is a protocol failure, not a
default. A gate that infers its own surface will eventually infer a weaker one, and that is exactly the case where
inferring is expensive.

| Surface        | Outbound at that moment                                                         |
| -------------- | ------------------------------------------------------------------------------- |
| `commit-msg`   | the declared message text and current ref name                                  |
| `pre-commit`   | the tracked tree and its names, then the staged additions                       |
| `pre-push`     | one declared immutable range: IDs, messages, names, and each commit's additions |
| `pull-request` | the declared tree, message, and range gates replayed independently              |
| `main`         | the ref, the head commit message, and the checked-out tree                      |

A range is screened commit by commit, never as its final files: a value one commit adds and the next deletes is still in
every clone. Each commit contributes only the lines it added, at the line numbers they occupy, labelled
`<commit>/<path>:<line>`; a merge contributes what it resolved beyond the automatic merge. Content the range did not add
is not screened again.

`pre-commit` screens the whole tracked tree, not only the change. A leak that is already committed does not become safe
because this particular commit did not introduce it.

## The Leaf

```bash
node scripts/outbound-preflight.mjs --surface <surface> \
  [--text <string>]... [--file <path>]... [--file-list <path>]... [--names-list <path>]... \
  [--terms <path>]
```

| Exit | Meaning    | What it means for publication  |
| ---: | ---------- | ------------------------------ |
|    0 | clean      | may proceed                    |
|    1 | blocked    | must not proceed; a finding    |
|    2 | scan error | must not proceed; not screened |

`1` and `2` are both refusals. They differ only in whether we know what is wrong. A scan that failed to run never counts
as a pass, and there is no allowlist, suppression, or bypass for either.

Leaf surfaces are `baseline`, `diff`, `commit`, `ref`, `pull-request`, `release`, and `logs`. A surface outside that set
exits `2`, and so does a surface given no input.

## How It Screens

Two layers, in this order:

1. **Shape screening.** Each input is matched against `shape-terms.txt`. The input's own path is screened too: a
   prohibited path is never printed, and appears as `<blocked-path>` instead.
2. **Credential scanning.** TruffleHog `v3.97.1`, pinned by SHA-256, downloaded once into a cache outside the
   repository, verified before extraction, and run offline with
   `--no-verification --no-update --fail --fail-on-scan-errors`. The scanner is extracted into a temporary directory
   beside the cache, stamped with the digest of the extracted executable, and published by one atomic rename, so the
   cache never holds a scanner without its stamp, and a cached scanner with a missing or mismatched stamp is refused as
   a scan error (exit 2).

Before either layer touches real material, a **canary** runs: an inert, unissued token-shaped marker assembled at run
time and scanned by the pinned scanner with verification disabled. The canary must produce a real detection while
sanitized output contains none of the marker. Missing detection, scanner errors, or disclosure block as scan errors;
temporary canary data is removed before continuation. It creates and reads no private key.

## The Shape Set

`shape-terms.txt` holds shapes, never values: an absolute home directory, a private address range, an internal hostname
suffix. It is published, so a denylist of real names would publish exactly what it exists to protect.

The shapes name machines, not ranges or identifiers. A private-range CIDR network prefix — last octet `0` followed by a
prefix length — is left alone, because a range reads the same on every network that uses it; a bare address, a port, a
URL path, and a prefix with host bits set still match. An underscore continues a token on both sides of a hostname, so a
dotted API member that starts with a suffix word is code, not a host.

A workspace that must also screen for named private identifiers keeps that list outside every public checkout and passes
it with `--terms`. That second layer is the owner's, not this repository's.

The set is validated before it is trusted. A set that is missing, unreadable, empty, only comments, malformed, or
holding a credential-shaped value makes the leaf exit `2`. An empty set is refused on purpose: nothing separates it from
"this repository has nothing to screen for" — the one answer that would be wrong.

## Output

The entire diagnostic vocabulary is four fields:

```text
[public-safety] <status> <detector> <path>:<line>
```

`status` is `finding`, `scan-error`, or `blocked`; `detector` is a class name from the shape set or a TruffleHog
detector name; `path` is the input as the caller named it, screened, and never the temporary copy a scanner read; `line`
is an integer.

None of the following ever appears — not on stdout, not on stderr, not in a temporary file, not in evidence: text that
matched, the values of terms, decoder output, verification errors, commit author data, or raw scanner JSON. The
scanner's raw output passes over a pipe held only in memory to a strict extractor of named fields, and nothing else
survives; an unrecognized record shape counts as a scan error, and a scan error blocks.

## What Is Prohibited

Secrets and credentials; personal data that was never meant to be public; absolute home paths of maintainers; internal
hostnames, addresses, and topology; identifiers of private repositories; and raw detector output from which any of these
could be recovered. The one exception, a private repository name its owner deliberately made public, is defined in
[Public Outbound Safety](../../repo-governance/conventions/security/public-outbound-safety.md#what-is-prohibited).

Make examples safe by swapping in semantic placeholders — `<api-token>`, `<private-host>`, `<repository-path>`. When a
placeholder would destroy what the artifact means, the artifact has no place in a public repository.

## Tests

```bash
node --test scripts/outbound-preflight.test.mjs scripts/outbound-preflight-faults.test.mjs \
  scripts/outbound-preflight-cache.test.mjs scripts/check-public-safety.test.mjs \
  scripts/lib/public-safety/*.test.mjs scripts/lib/public-safety-test-harness.test.mjs
```

`pnpm run test:unit` runs the same files with the rest of the unit suite. A RED run installs a stub that refuses
nothing, which points both entries at it, with `node --import` and a data URL that calls `installRedStub`; every refusal
assertion must then fail. The shared helpers, including the depth bound on PATH stand-ins, are in
`scripts/lib/public-safety-test-harness.mjs`.

Each file of the former shell suite is covered by these node:test names. Titles are shortened here; the file names are
exact.

| Former case                              | node:test cases                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `010-missing-term-set`                   | outbound-preflight.test: a missing term set blocks                             |
| `020-empty-term-set`                     | outbound-preflight.test: an empty or comments-only term set blocks             |
| `030-malformed-term-set`                 | outbound-preflight.test: malformed term sets block and name the fault          |
| `040-matching-content`                   | outbound-preflight.test: matching content and a matching ref name              |
| `050-clean-content`                      | outbound-preflight.test: clean content passes, synthetic and tracked sets      |
| `060-non-disclosing-output`              | outbound-preflight.test: a blocked run names findings without disclosure       |
| `070-surface-coverage`                   | outbound-preflight.test: every surface accepts, blocks, and rejects            |
| `080-tracked-shape-set`                  | outbound-preflight.test: the tracked shape set matches its shapes              |
| `090-surface-dispatch`                   | check-public-safety.test: the gate refuses an unset, empty, or unknown surface |
| `100-credential-finding-names-its-input` | check-public-safety.test: a credential finding names its input                 |
| `110-file-list-inputs`                   | outbound-preflight.test: NUL-delimited lists, and an unterminated last entry   |
| `120-large-tree-dispatch`                | check-public-safety.test: a tracked tree of many long names                    |
| `130-hook-environment-isolation`         | check-public-safety.test: a suite under a hook's Git variables                 |
| `140-cidr-network-prefix`                | outbound-preflight.test: CIDR network prefixes and host forms                  |
| `150-hostname-trailing-underscore`       | outbound-preflight.test: a hostname with a trailing identifier continuation    |
| `160-range-history`                      | check-public-safety.test: a range screens commit by commit                     |
| `170-canary-fails-closed`                | outbound-preflight-faults.test: the scanner, canary faults, and a signal       |
| `180-…-without-its-stamp`                | outbound-preflight-cache.test: the eleven scanner-cache scenarios              |
| `190-failing-producer-fails-closed`      | check-public-safety.test: a failing producer; an unreadable screening program  |
| `200-empty-range-and-failed-listing`     | check-public-safety.test: an empty pre-push range; a failed rev-list           |
| `210-range-loops-fail-closed`            | check-public-safety.test: a range listing that ends early; a path listing      |
| `220-leaf-loops-fail-closed`             | lib/public-safety/seams.test: each list and loop of the leaf ends refused      |
| `230-verdict-ledger-fails-closed`        | lib/public-safety/seams.test: the findings ledger cannot be counted or written |

The former shell assertion helpers, fixtures, and runner are replaced by the node:test runner and the harness. Each test
file runs in its own process; a failing test names its claim, never a value.

The fault injections the shell used through `PATH` and `read` now use the same failures: PATH stand-ins that exec the
real program by an absolute path, resolved before PATH changes; injected readers in the seams tests; and the stub
preload.

## Adopting This Directory

The files here are Node modules and text, checked by the repository's own oxlint, oxfmt, and type gates, so a repository
with those gates can adopt them as byte-identical copies. The synthetic term set is written with `printf` rather than a
heredoc, so a formatter re-indenting a heredoc body cannot turn its tab separators into spaces.
