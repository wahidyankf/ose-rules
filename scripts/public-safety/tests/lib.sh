#!/usr/bin/env bash
# ==============================================================================
# lib.sh — assertion and fixture helpers for the public-safety test cases
# ==============================================================================
# Each case file sources this file, then calls these helpers from its own bash
# program. Sourcing it sets no shell options and runs no commands; it defines the
# helpers and run_case, which every case file calls last.
# ==============================================================================

# Assertions. Each prints the claim, never the data, so a failing suite cannot
# become the disclosure the suite exists to prevent.
assert_exit() {
	local want=$1 got=$2 what=${3:-exit code}
	if [[ "${want}" != "${got}" ]]; then
		echo "    expected ${what} ${want}, got ${got}" >&2
		return 1
	fi
}

assert_contains() {
	local needle=$1 hay=$2 what=${3:-output}
	if [[ "${hay}" != *"${needle}"* ]]; then
		echo "    expected ${what} to contain: ${needle}" >&2
		return 1
	fi
}

assert_absent() {
	# Deliberately does not print the needle: this is the non-disclosure
	# assertion, and naming the value on failure would disclose it.
	local needle=$1 hay=$2 what=${3:-output}
	if [[ "${hay}" == *"${needle}"* ]]; then
		echo "    ${what} disclosed a value it must never contain (${#needle} chars, not shown)" >&2
		return 1
	fi
}

# A synthetic term set, so no real private identifier is written into a test
# file or into this repository's test output.
write_synthetic_terms() {
	local path=$1
	# printf rather than a tab-aligned heredoc: a formatter re-indenting heredoc
	# bodies would turn the tab separators into spaces and break the term set.
	{
		printf '%s\n' '# synthetic term set, generated per test run'
		printf '%s\t%s\t%s\n' maintainer-path literal "${SYNTHETIC_TERM:?SYNTHETIC_TERM is unset: run.sh sets it for each case}"
		printf '%s\t%s\t%s\n' internal-hostname regex '\bsynthetic-host-[0-9]{4}\.invalid\b'
	} >"${path}"
}

# Fabricated locally, never issued by a service. Assemble the detector shape
# only at runtime; neither a private key nor a complete token is stored here.
write_inert_credential() {
	printf '%s%s%s%s%s%s\n' 'ghp' '_' '8nW3cP6aB' '4yL9dU2xD' '7eS0qJ5rG' '1tM8vK3fZ' >"$1"
}

# run_case is the last line of every case file. It calls the case's run function, and
# records that run returned 0 by creating CASE_RUN_MARKER, which the runner checks. Only a
# run that returns 0 creates it, so a case that defines no run, fails inside run, exits 0
# from inside run, or never reaches this line cannot pass.
run_case() {
	if ! declare -F run >/dev/null; then
		echo "    case defines no run function" >&2
		return 1
	fi
	run || return 1
	: >"${CASE_RUN_MARKER:?set by the runner before it runs this case}"
}
