---
description: >-
  Register of the dependency and toolchain versions this repository pins against published advisories, each with its
  advisories, severities, release dates, justification, and who applied it.
when_to_use: >-
  Use when a pinned dependency, runtime, or tool needs its advisory status, its waiver, or its open decision checked.
---

# Security Waivers

This register records each version that this repository pins against a published advisory, or pins through the security
waiver path of the [Dependency Bump Policy](../../repo-governance/development/workflow/dependency-bump-policy.md). Each
entry names the package and the pinned version, each advisory with its link and severity, the pinned version's release
date, the justification, and who applied it. It also records each release-age exception, with the approval behind it.

Facts were checked on 2026-12-25 (DU-24) and 2026-12-27 (DU-43) against the OSV database (api.osv.dev), the GitHub
Advisory Database, and PyPI and python.org release dates. An advisory published after that date is not reflected here.
The entries dated 2027-01-01 state their own check date.

## Bump Record: Delivery Unit DU-43

| Field       | Value                                                                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Bump date   | 2026-12-27                                                                                                                               |
| Cutoff date | 2026-10-28, the bump date minus 60 days; soak-path versions must be released on or before it                                             |
| Applied by  | implementation agent, delivery unit DU-43                                                                                                |
| Files       | `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `package.json`, `scripts/security-scanners/pyproject.toml`, `scripts/security-scanners/uv.lock` |

## Bump Record: Delivery Unit DU-24

| Field       | Value                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------- |
| Bump date   | 2026-12-25                                                                                    |
| Cutoff date | 2026-10-26, the bump date minus 60 days; soak-path versions must be released on or before it  |
| Applied by  | implementation agent, delivery unit DU-24                                                     |
| Files       | `scripts/security-scanners/pyproject.toml`, `scripts/security-scanners/uv.lock`, `.mise.toml` |

## Release Age: Python Tools

- **Rule:** `scripts/security-scanners/pyproject.toml` sets `exclude-newer = "2026-12-18T00:00:00Z"` under `[tool.uv]`,
  seven days before the 2026-12-25 re-lock. The repository's pnpm `minimumReleaseAge` is also seven days, so no Python
  release uploaded after the cutoff resolves. The date is fixed, so later re-locks keep the same cutoff.
- **Relative setting not kept:** `exclude-newer = "7 days"` was tried first. uv resolved it to 2026-12-18T08:27Z, which
  admitted filelock 4.6.2, uploaded at 2026-12-18T00:16Z, so the fixed date was used instead.
- **Re-lock:** `uv lock` with uv 0.13.5 moved eight packages to the newest release uploaded before the cutoff. No direct
  dependency or override changed.

| Package          | Before (uploaded)      | After (uploaded)      |
| ---------------- | ---------------------- | --------------------- |
| bracex           | 3.4 (2026-12-19)       | 3.3 (2026-12-15)      |
| filelock         | 4.7.0 (2026-12-18)     | 4.6.1 (2026-12-15)    |
| platformdirs     | 4.16.0 (2026-12-18)    | 4.15.1 (2026-12-15)   |
| protobuf         | 7.37.1 (2026-12-18)    | 7.37.0 (2026-12-09)   |
| pygments         | 2.21.1 (2026-12-22)    | 2.21.0 (2026-08-17)   |
| python-multipart | 0.0.37 (2026-12-18)    | 0.0.36 (2026-12-17)   |
| rpds-py          | 2026.12.2 (2026-12-24) | 2026.9.1 (2026-10-04) |
| starlette        | 1.11.2 (2026-12-19)    | 1.10.0 (2026-10-24)   |

- **Checks on 2026-12-25:** the newest upload-time in `uv.lock` is 2026-12-17T11:27Z, before the cutoff.
  `uv lock --locked` and the pip-audit gate exit 0, and pip-audit reports no known vulnerabilities in the locked graph.
  The ruff, Semgrep, and python-tests gates exit 0. No waiver or lint suppression was added.

## Results per Package

| Package                                                    | Pinned  | Released   | Result           | Basis                                                     |
| ---------------------------------------------------------- | ------- | ---------- | ---------------- | --------------------------------------------------------- |
| semgrep                                                    | 1.182.0 | 2026-10-20 | clear            | no OSV entry                                              |
| ruff                                                       | 0.17.2  | 2026-10-22 | clear            | no OSV entry                                              |
| pip-audit                                                  | 2.10.1  | 2026-06-10 | clear            | no OSV entry                                              |
| uv                                                         | 0.13.5  | 2026-10-22 | clear, soak path | fixes GHSA-hq85-5cpj-mr62 (fixed in 0.13.4); no OSV entry |
| CPython                                                    | 3.14.11 | 2026-12-08 | waiver           | patches eight advisories on 3.14.10; two stay open        |
| mcp                                                        | 1.30.0  | 2026-09-07 | waiver           | patches five advisories on 1.29.0                         |
| wcmatch                                                    | 13.0.0  | 2026-12-01 | waiver           | outside two advisories that reach 8.5.2                   |
| opentelemetry-api, -sdk, -proto, -exporter-otlp-proto-http | 1.45.2  | 2026-10-29 | waiver           | patches two advisories on opentelemetry-api 1.37.0        |
| opentelemetry-instrumentation, -requests, -threading       | 0.66b2  | 2026-10-29 | clear            | no OSV entry for the packages checked                     |
| c8                                                         | 12.0.0  | 2026-07-14 | clear, soak path | no OSV entry; the newest c8 release, past the soak        |
| coverage (Python)                                          | 7.17.0  | 2026-10-22 | clear, soak path | no OSV entry; 7.18.0 (2026-11-29) is past the cutoff      |
| minimatch                                                  | 11.0.26 | 2026-12-25 | waiver           | patches every advisory listed in its waiver               |
| glob                                                       | 15.0.14 | 2026-12-25 | waiver           | patches every advisory listed in its waiver               |

The pip-audit gate audits the whole locked graph, including the transitive OpenTelemetry packages that this table does
not list one by one.

## Waiver: mcp

- **Package and pin:** mcp 1.30.0, released 2026-09-07. Semgrep 1.182.0 pins `mcp==1.29.0`, and the override in
  `scripts/security-scanners/pyproject.toml` replaces that pin.
- **Advisories on 1.29.0, each cleared by 1.30.0:**

| Advisory            | CVE             | Severity (GitHub) | CVSS 3.1 | Published  | Summary                                                                         |
| ------------------- | --------------- | ----------------- | -------- | ---------- | ------------------------------------------------------------------------------- |
| GHSA-qx49-fqc8-xw99 | CVE-2026-115563 | high              | 7.5      | 2026-11-19 | OAuth client could send credentials to an authorization server the server chose |
| GHSA-84m7-p3x7-pcfv | CVE-2026-59951  | medium            | 7.5      | 2026-10-15 | Unbounded session accumulation in the StreamableHTTP transport                  |
| GHSA-w4fh-qvv9-3v23 | CVE-2026-116684 | medium            | 6.8      | 2026-10-27 | Bearer-token authentication accepts tokens issued for another server            |
| GHSA-rwrf-2pqf-9j8j | CVE-2026-116686 | medium            | 6.5      | 2026-10-27 | Client fetched server-chosen `$ref` URLs while validating tool results          |
| GHSA-5h93-6whr-6q8j | CVE-2026-116685 | medium            | 5.9      | 2026-10-27 | HTTP client followed cross-origin redirects that carried custom headers         |

- **Justification:** every listed range ends below 1.30.0. 1.30.0 is the newest 1.x release, and no OSV entry lists it.
  The newer 2.x line is a separate major version and is not selected.
- **Applied by:** implementation agent, delivery unit DU-24, on 2026-12-25.

## Waiver: wcmatch

- **Package and pin:** wcmatch 13.0.0, released 2026-12-01. Semgrep 1.182.0 requires `wcmatch~=8.3`; the newest 8.x
  release is 8.5.2 (2024-05-15), and both advisories below reach it.
- **Advisories:**

| Advisory            | CVE             | Severity (GitHub) | CVSS 3.1 | Published  | Affected range | Summary                                                             |
| ------------------- | --------------- | ----------------- | -------- | ---------- | -------------- | ------------------------------------------------------------------- |
| GHSA-53pm-wgxf-c6qf | CVE-2026-132276 | medium            | 5.9      | 2026-11-20 | up to 11.1     | Polynomial-time ReDoS on untrusted names with multi-star patterns   |
| GHSA-5fhc-4v76-7q52 | CVE-2026-141598 | medium            | 5.9      | 2026-12-22 | up to 12.0.4   | Polynomial-time ReDoS on untrusted paths with several `**` patterns |

- **Justification:** 13.0.0 is outside both ranges, and no OSV entry lists it. The newer 13.0.2 (2026-12-19) is also
  clear, and is not selected under the settled decision; see Open Points.
- **Applied by:** implementation agent, delivery unit DU-24, on 2026-12-25.

## Waiver: OpenTelemetry

- **Packages and pins:** opentelemetry-api, -sdk, -proto, and -exporter-otlp-proto-http 1.45.2, released 2026-10-29;
  opentelemetry-instrumentation-requests and -threading 0.66b2, released 2026-10-29. Semgrep 1.182.0 requires the 1.37
  line and `~=0.58b0`, and the overrides replace both.
- **Advisories on opentelemetry-api 1.37.0, each cleared by 1.45.2:**

| Advisory            | CVE             | Severity (GitHub) | CVSS 3.1 | Published  | Affected range | Summary                                                 |
| ------------------- | --------------- | ----------------- | -------- | ---------- | -------------- | ------------------------------------------------------- |
| GHSA-mf5v-w3w3-f6cg | CVE-2026-126360 | medium            | 5.3      | 2026-11-13 | up to 1.45.1   | Quadratic-time traceparent parsing, a denial of service |
| GHSA-xcq7-p3pf-p88h | CVE-2026-114603 | medium            | 5.3      | 2026-10-22 | up to 1.45.0   | Unbounded tracestate parsing                            |

- **Justification:** the 1.45.2 pins clear both advisories and keep the API, SDK, and exporter on one release line. No
  advisory was found for the SDK 1.37.0, the exporter, or the instrumentation 0.58b0 packages. The instrumentation
  packages move with the API so that the whole set stays on one line.
- **Applied by:** implementation agent, delivery unit DU-24, on 2026-12-25.

## Waiver: minimatch and glob

- **Packages and pins:** minimatch 11.0.26 (released 2026-12-25T21:36Z) and glob 15.0.14 (released 2026-12-25T21:52Z),
  reached through `c8` 12.0.0 and `test-exclude` 8.0.0 as devDependencies. The overrides in `pnpm-workspace.yaml`
  replace minimatch below 11.0.26 from 7.0.0, and glob below 15.0.14 from 9.2.0. The lockfile holds one version of each.
- **History:** delivery unit DU-43 pinned minimatch 11.0.13 and glob 14.0.9 on 2026-12-27. Advisories published on
  2026-12-30 and 2026-12-31 reached both pins. The audit fix of 2027-01-01 replaced them once the patched releases
  passed the seven-day floor of `minimumReleaseAge`.
- **Path:** Path C, the security-override waiver. No release of either package is both past the 60-day soak and free of
  these advisories. Each pin was the newest release past the seven-day floor when applied on 2027-01-01.
- **Why minimatch 11.0.26 and not 11.0.25:** 11.0.25 is the first release that patches every minimatch advisory below.
  glob 15.0.14 requires minimatch `^11.0.26`, and 11.0.26 also passed the floor, so one version serves both consumers.
- **Advisories on the DU-43 pins, cleared by this audit fix:**

| Advisory            | CVE             | Severity (GitHub) | Published  | Package   | Affected range     | Patched |
| ------------------- | --------------- | ----------------- | ---------- | --------- | ------------------ | ------- |
| GHSA-p9q2-3w37-w9wr | CVE-2026-162207 | medium            | 2026-12-30 | minimatch | >=11.0.0 <11.0.25  | 11.0.25 |
| GHSA-69rp-mmxg-f33g | CVE-2026-162208 | medium            | 2026-12-31 | minimatch | >=11.0.0 <=11.0.22 | 11.0.23 |
| GHSA-x3pc-7mcg-p4r2 | CVE-2026-162209 | medium            | 2026-12-31 | minimatch | >=11.0.8 <11.0.14  | 11.0.14 |
| GHSA-ph72-6qx5-m2gq | CVE-2026-162270 | medium            | 2026-12-30 | glob      | >=10.4.0 <=15.0.4  | 15.0.5  |
| GHSA-w4g8-mp59-hhc3 | CVE-2026-162268 | low               | 2026-12-31 | glob      | >=9.2.0 <15.0.14   | 15.0.14 |

- **Advisories on earlier minimatch releases, also cleared:**

| Advisory            | CVE             | Severity (OSV) | Published  | Summary                                                               |
| ------------------- | --------------- | -------------- | ---------- | --------------------------------------------------------------------- |
| GHSA-g3hv-75wg-m249 | CVE-2026-118764 | moderate       | 2026-10-30 | Denial of service through globparts amplification (below 11.0.1)      |
| GHSA-c859-jr93-m5j4 | CVE-2026-140006 | moderate       | 2026-12-01 | minimatch.escape() output matches more or less than the literal input |
| GHSA-cf2h-pxjq-68xw | CVE-2026-140008 | high           | 2026-12-01 | Quadratic compile time for long wildcard patterns (11.0.0 to 11.0.6)  |
| GHSA-hqmv-qgp3-jx75 | CVE-2026-140007 | moderate       | 2026-12-01 | Global pattern cache retains large expansions (11.0.3 to 11.0.7)      |
| GHSA-3924-r96c-gp9w | CVE-2026-141514 | low, CVSS 3.7  | 2026-12-04 | Proto key bypasses cache-key weighting in the shared matcher cache    |

- **Advisories on earlier glob releases, also cleared:**

| Advisory            | CVE             | Severity (OSV) | Published  | Summary                                                                  |
| ------------------- | --------------- | -------------- | ---------- | ------------------------------------------------------------------------ |
| GHSA-qxr8-q827-836c | CVE-2026-137196 | moderate       | 2026-12-01 | `ignore` patterns lack the braceExpandMax limit applied to `pattern`     |
| GHSA-3g3m-2fjr-6pw4 | CVE-2026-118773 | moderate       | 2026-10-30 | AbortSignal cancellation bypass allows post-timeout filesystem traversal |

- **Major line change (glob 14 to 15):** glob 15 removes the stream API, requires Node 20 or 22 and later, and moves to
  path-scurry 4. `test-exclude` calls only `glob()` and `glob.sync()`, and the repository's Node 24.24.0 meets the
  range. With this repository's coverage settings, and with two other include and exclude sets, `test-exclude` listed
  the same files through both calls before and after the move.
- **Justification:** c8 is a development dependency that measures test coverage on trusted local checkouts. Neither
  package ships with the catalog, and the GitHub Advisory Database listed no advisory for minimatch 11.0.26 or glob
  15.0.14 on 2027-01-01. The coverage gate (`pnpm run test:coverage`) runs the c8 path against the pins.
- **Applied by:** agent-applied by the implementation agent (swe-developer), audit fix, on 2027-01-01. The earlier pins
  were applied by delivery unit DU-43.

## Release-Age Exception: HIPPO

- **Package and pin:** HIPPO v0.15.0, released 2027-01-01T11:51Z, pinned in `hippo.lock` in place of v0.14.0.
- **Rule excepted:** the release was less than one day old at the repin, inside both the 60-day soak of the Dependency
  Bump Policy and the seven-day dependency age this repository applies. HIPPO is the owner's own tool.
- **Advisories:** none listed in the HIPPO repository's security advisories on 2027-01-01.
- **Approval:** approved by the repository owner in chat, 2027-01-01 (before 00:40 UTC), covering the HIPPO v0.15.0
  release and repin.
- **Applied by:** the repin commit of 2027-01-01, on that approval; recorded by the implementation agent (swe-developer)
  on 2027-01-01.

## Release-Age Exception: Pins of Pull Request 211

- **Rule excepted:** the 14-day age floor that the review of pull request 211 applies. That rule does not change.
- **Scope:** one-off. It covers only the five pins below, in pull request 211, and is no precedent for any other
  package, version, or pull request.

| Package and version                          | Published         | Clears 14 days    | Review date |
| -------------------------------------------- | ----------------- | ----------------- | ----------- |
| HIPPO v0.15.0                                | 2027-01-01T11:51Z | 2027-01-15T11:51Z | 2027-01-15  |
| minimatch 11.0.26                            | 2026-12-25T21:36Z | 2027-01-08T21:36Z | 2027-01-08  |
| glob 15.0.14                                 | 2026-12-25T21:52Z | 2027-01-08T21:52Z | 2027-01-08  |
| @isaacs/nonrecursive-glob-match 1.1.13       | 2026-12-25T17:58Z | 2027-01-08T17:58Z | 2027-01-08  |
| path-scurry 4.1.5 (required by glob 15.0.14) | 2026-12-22T20:31Z | 2027-01-05T20:31Z | 2027-01-08  |

- **Approval:** the repository owner, in chat, 2027-01-01. It covers the merge of this pull request with its pins inside
  the floor.
- **Review:** on each review date, re-check the advisories for the pins listed with it.
- **Recorded by:** the implementation agent (swe-developer) on 2027-01-01, from the approval as the coordinating session
  reported it.

## Toolchain Pins

### uv 0.13.5, not 0.13.1

The plan named uv 0.13.1. GHSA-hq85-5cpj-mr62 (CVE-2026-119327, published 2026-10-20, GitHub severity critical) says
uv's bundled CA store trusted an emSign root whose intermediate CA keys were compromised. It affects every release
before 0.13.4, so 0.13.1 is not pinned. uv 0.13.5 (released 2026-10-22, on or before the cutoff) is the newest soak-path
release with no OSV entry. 0.13.6 (released 2026-10-27) falls after the cutoff. No long-term-support line was identified
for uv, so the soak path applies.

### CPython 3.14.11

Pinned in `.mise.toml` and used by `requires-python`. python.org lists the release date as 2026-12-08. No release passes
both the soak path and vulnerability clearance, so the pin is under the waiver below.

## Waiver: CPython

- **Package and pin:** CPython 3.14.11, released 2026-12-08, after the cutoff of 2026-10-26.
- **Why no soak-path release qualifies:** the newest releases on or before the cutoff are 3.14.10, 3.15.2, and 3.13.18,
  all released 2026-10-25. Each has published advisories that only a later release patches, or none patches yet.
- **Advisories on 3.14.10 that 3.14.11 clears**, according to OSV:

| Advisory                                                         | Severity (CNA, CVSS 4.0) | Published  | Summary                                                           |
| ---------------------------------------------------------------- | ------------------------ | ---------- | ----------------------------------------------------------------- |
| [CVE-2026-119170](https://osv.dev/vulnerability/CVE-2026-119170) | high, 8.2                | 2026-11-06 | FIPS enforcement regression in hashlib, 3.14.10 only              |
| [CVE-2026-107784](https://osv.dev/vulnerability/CVE-2026-107784) | medium, 6.3              | 2026-11-23 | tarfile filters accept drive-relative paths on Windows            |
| [CVE-2026-115559](https://osv.dev/vulnerability/CVE-2026-115559) | medium, 6.3              | 2026-11-10 | imaplib STARTTLS keeps plaintext read before the handshake        |
| [CVE-2026-124249](https://osv.dev/vulnerability/CVE-2026-124249) | medium, 6.3              | 2026-11-09 | http.cookiejar applies an expired cookie before the policy check  |
| [CVE-2026-115791](https://osv.dev/vulnerability/CVE-2026-115791) | medium, 5.3              | 2026-11-10 | archive command lines can import modules from the extracted files |
| [CVE-2026-116566](https://osv.dev/vulnerability/CVE-2026-116566) | medium, 5.3              | 2026-10-29 | socket.getaddrinfo accepts embedded null bytes                    |
| [CVE-2026-16052](https://osv.dev/vulnerability/CVE-2026-16052)   | low, 2.3                 | 2026-11-12 | http.cookies allows attribute injection through semicolons        |
| [CVE-2026-103995](https://osv.dev/vulnerability/CVE-2026-103995) | low, 2.0                 | 2026-10-27 | lenient integer parsing in HTTP body and chunk framing            |

- **Advisories still open on 3.14.11, with no patched release yet** (3.15.3 carries both as well):

| Advisory                                                         | Severity (CNA, CVSS 4.0) | Published  | Summary                                                              |
| ---------------------------------------------------------------- | ------------------------ | ---------- | -------------------------------------------------------------------- |
| [CVE-2026-147483](https://osv.dev/vulnerability/CVE-2026-147483) | medium, 6.9              | 2026-12-11 | http.client accepts conflicting Content-Length headers               |
| [CVE-2026-19552](https://osv.dev/vulnerability/CVE-2026-19552)   | none, 0.0                | 2026-11-09 | ssl.get_server_certificate with ca_certs does not check the identity |

- **Justification:** 3.14.11 is the newest release of the planned 3.14 line and clears every advisory above that a
  release patches. No tracked Python file imports the affected modules; installed tool dependencies, such as the HTTP
  client that pip-audit uses, were not examined.
- **Re-check:** move to the first release that patches the two open advisories.
- **Applied by:** implementation agent, delivery unit DU-24, on 2026-12-25.

## Waiver: js-yaml and @isaacs/nonrecursive-glob-match (audit fix, 2027-01-01)

- **Packages and pins:** js-yaml 4.3.3, released 2026-12-06, and @isaacs/nonrecursive-glob-match 1.1.13, released
  2026-12-25. Both are transitive dependencies. An override in `pnpm-workspace.yaml` replaces js-yaml 4.3.2.
  @isaacs/nonrecursive-glob-match has no override: minimatch 11.0.26 requires `^1.1.13`, and the lockfile holds 1.1.13.
- **Advisories cleared:**

| Advisory            | Package                         | Severity (GitHub) | Published  | Affected range   | Patched |
| ------------------- | ------------------------------- | ----------------- | ---------- | ---------------- | ------- |
| GHSA-2xrw-5p2q-h55j | js-yaml                         | high              | 2026-12-30 | >=4.0.0 <4.3.3   | 4.3.3   |
| GHSA-69rp-mmxg-f33g | @isaacs/nonrecursive-glob-match | medium            | 2026-12-31 | >=1.0.1 <=1.1.10 | 1.1.11  |

- **Path:** Path C, the security-override waiver. No clean release of either package is both past the 60-day soak and
  free of these advisories. Each pin was the newest patched release past the seven-day floor of `minimumReleaseAge` on
  2027-01-01. js-yaml 4.3.3 is the newest 4.x release. @isaacs/nonrecursive-glob-match 1.1.14 passes the floor from
  2027-01-04T22:05Z.
- **History:** the first step of this audit fix pinned @isaacs/nonrecursive-glob-match 1.1.11 by override, replacing
  1.1.9, before 1.1.13 passed the floor. The minimatch fix later that day raised it to 1.1.13 and the override was
  removed.
- **Clearance:** the GitHub Advisory Database lists no advisory for js-yaml 4.3.3 or @isaacs/nonrecursive-glob-match
  1.1.13 as of 2027-01-01.
- **Applied by:** agent-applied by the implementation agent (swe-developer), audit fix, on 2027-01-01.

## Open Points

1. **Two CPython advisories stay open on 3.14.11.** No published release patches them; see Waiver: CPython.
2. **Newer clear releases exist for three waivers.** wcmatch 13.0.2 (2026-12-19), opentelemetry-api 1.45.3 (2026-12-01)
   and 1.46.2 (2026-12-17), and opentelemetry-sdk 1.46.2 have no OSV entry. The waiver path asks for the most recent
   version that patches the advisories, while the settled decision keeps 13.0.0 and 1.45.2. The owner decides whether a
   follow-up bump moves them.
3. **The uv pin differs from the plan**, for the reason in the uv section above.
