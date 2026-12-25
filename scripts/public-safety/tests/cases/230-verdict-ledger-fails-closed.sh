# shellcheck shell=bash
# shellcheck source=scripts/public-safety/tests/lib.sh
source "${PUBLIC_SAFETY_ROOT:?set by the runner before it runs this case}/scripts/public-safety/tests/lib.sh"
: "${CASE_TMP:?set by the runner before it runs this case}"
: "${PREFLIGHT:?set by the runner before it runs this case}"
: "${SYNTHETIC_TERM:?set by the runner before it runs this case}"
# The verdict counts the findings ledger, and every finding is appended to it. A ledger that cannot be counted yields an
# empty count, which reads as zero and so as clean; an append that fails loses a finding and the same clean verdict follows.
# The fault below makes the work directory's ledger path a directory, so every read and write of the ledger fails. A
# clean input must then block with a scan error, and an input holding a term must block too. The controls run with no
# fault: the term blocks as a finding, and the clean input passes.
run() {
	local real_mktemp shadow clean planted binary terms out rc
	real_mktemp=$(command -v mktemp) || return 1
	shadow="${CASE_TMP}/shadow"
	mkdir -p "${shadow}" || return 1

	# A mktemp that behaves as the real one, and for the preflight's own work directory also makes its findings ledger
	# a directory. Every other mktemp call passes through unchanged.
	cat >"${shadow}/mktemp" <<'EOF'
#!/usr/bin/env bash
dir=$("${REAL_MKTEMP}" "$@") || exit $?
case "$*" in
*public-safety.XXXXXX*)
	mkdir -- "${dir}/findings.txt" || exit 1
	;;
esac
printf '%s\n' "${dir}"
EOF
	chmod +x "${shadow}/mktemp" || return 1

	clean="${CASE_TMP}/clean.md"
	planted="${CASE_TMP}/planted.md"
	# A binary input's term match is reported at line 0 with no status check, so its lost finding would pass silently.
	binary="${CASE_TMP}/planted.bin"
	terms="${CASE_TMP}/terms.tsv"
	printf 'ordinary text\n' >"${clean}" || return 1
	printf 'notes kept at %s\n' "${SYNTHETIC_TERM}" >"${planted}" || return 1
	printf 'notes kept at %s\000\n' "${SYNTHETIC_TERM}" >"${binary}" || return 1
	write_synthetic_terms "${terms}" || return 1

	# Control: with no fault, the term is a finding and the leaf blocks, in a text input and in a binary one.
	out=$(bash "${PREFLIGHT}" --surface commit --file "${planted}" --terms "${terms}" 2>&1)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a term with a working ledger" || return 1
	out=$(bash "${PREFLIGHT}" --surface commit --file "${binary}" --terms "${terms}" 2>&1)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a binary input with a term and a working ledger" || return 1

	# Control: with no fault, a clean input passes.
	out=$(bash "${PREFLIGHT}" --surface commit --file "${clean}" --terms "${terms}" 2>&1)
	rc=$?
	assert_exit 0 "${rc}" "control exit code for a clean input with a working ledger" || return 1

	# The ledger cannot be counted: the clean input must not come back clean.
	out=$(REAL_MKTEMP="${real_mktemp}" PATH="${shadow}:${PATH}" bash "${PREFLIGHT}" \
		--surface commit --file "${clean}" --terms "${terms}" 2>&1)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the findings ledger cannot be counted" || return 1
	assert_contains "blocked scan-error" "${out}" "unreadable-ledger diagnostic" || return 1

	# The ledger cannot be written: the term finding is lost, so the leaf must not report clean.
	out=$(REAL_MKTEMP="${real_mktemp}" PATH="${shadow}:${PATH}" bash "${PREFLIGHT}" \
		--surface commit --file "${binary}" --terms "${terms}" 2>&1)
	rc=$?
	assert_exit 2 "${rc}" "exit code when a finding cannot be appended to the ledger" || return 1
	assert_contains "blocked scan-error" "${out}" "unwritable-ledger diagnostic" || return 1
	assert_absent "${SYNTHETIC_TERM}" "${out}" "scan error output" || return 1
}

run_case
