# Public-Safety Libraries

The logic of the public-safety gate and its leaf. The Node entries sit one level up in `scripts/`:
`check-public-safety.mjs` (the gate) and `outbound-preflight.mjs` (the leaf). Each entry stays thin and calls one
function here.

- `scan.mjs`: the refusal (`ScanError`), the child runs, the interrupt watch, and the read checks every module shares.
- `text.mjs`: byte-exact text helpers: NUL-delimited records, the shell's `read` fields, and the added lines of a diff.
- `terms.mjs`: the term set, validated line by line before it is trusted.
- `screen.mjs`: screening of every input against every term, and the findings ledger.
- `inputs.mjs`: the leaf's arguments, its staged texts and name lists, and the hard links the scanner reads.
- `scanner.mjs`: the pinned TruffleHog build, its approved digests, its cache entry, and the atomic publish.
- `credential.mjs`: the credential scan over the scanner's records, and the canary that proves detection first.
- `history.mjs`: the range history, which screens each commit of a range on its own.
- `preflight.mjs`: one leaf run, from argument parsing to the verdict.
- `check.mjs`: the gate's surfaces, its Git listings, and the leaf runs it hands them to.

The `*.test.mjs` files beside each module hold its `node:test` cases. `seams.test.mjs` drives the loops that a short
list must refuse, and `refusals-*.test.mjs` drive the refusal branches.
