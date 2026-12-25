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

# read: the builtin, forwarded with -r. Every read the scripts under test make passes -r, so forwarding it changes no
# read. While a case has armed a read fault (arm_read_fault), this wrapper reports end of input for one named read.
read() {
	local __rf_caller="${FUNCNAME[1]:-}" __rf_outer="${FUNCNAME[2]:-}" __rf_last __rf_seen=0
	# Bash names the top level `main` in FUNCNAME; the top level is an empty caller here.
	[[ "${__rf_caller}" == main ]] && __rf_caller=""
	[[ "${__rf_outer}" == main ]] && __rf_outer=""
	if [[ -n "${READ_FAULT_VARIABLE:-}" ]]; then
		__rf_last=${*: -1}
		if [[ "${__rf_last}" == "${READ_FAULT_VARIABLE}" && "${__rf_caller}" == "${READ_FAULT_CALLER:-}" &&
			"${__rf_outer}" == "${READ_FAULT_OUTER:-}" ]]; then
			[[ -s "${READ_FAULT_COUNTER}" ]] && __rf_seen=$(<"${READ_FAULT_COUNTER}")
			__rf_seen=$((__rf_seen + 1))
			printf '%s\n' "${__rf_seen}" >"${READ_FAULT_COUNTER}"
			if [[ ${__rf_seen} -eq ${READ_FAULT_AT} ]]; then
				printf -v "${__rf_last}" '%s' ''
				return 1
			fi
		fi
	fi
	builtin read -r "$@"
}

# arm_read_fault <variable> <caller> <outer> <occurrence>: from this call on, in this shell and in every child that
# inherits it, the <occurrence>th `read` of <variable> made directly by function <caller> (empty: top level), under
# function <outer> (empty: none), reports end of input without reading: it clears the variable, as end of input does,
# and returns 1. Every other read is unchanged. Call it inside a command substitution, so the fault ends with that
# substitution.
arm_read_fault() {
	READ_FAULT_VARIABLE=$1
	READ_FAULT_CALLER=$2
	READ_FAULT_OUTER=$3
	READ_FAULT_AT=$4
	READ_FAULT_COUNTER="${CASE_TMP:?set by the runner before it runs this case}/read-fault-count"
	: >"${READ_FAULT_COUNTER}" || return 1
	export READ_FAULT_VARIABLE READ_FAULT_CALLER READ_FAULT_OUTER READ_FAULT_AT READ_FAULT_COUNTER
	export -f read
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
