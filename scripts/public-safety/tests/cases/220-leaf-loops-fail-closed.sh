# shellcheck shell=bash
# shellcheck source=scripts/public-safety/tests/lib.sh
source "${PUBLIC_SAFETY_ROOT:?set by the runner before it runs this case}/scripts/public-safety/tests/lib.sh"
: "${CASE_TMP:?set by the runner before it runs this case}"
: "${PREFLIGHT:?set by the runner before it runs this case}"
: "${SYNTHETIC_TERM:?set by the runner before it runs this case}"
# The leaf's loops over its inputs, its term set, and its screening lists must each read all of their input. A list that
# ends early drops an input, a term, or a finding, and the scan would report clean over what it never read. Each fault
# below ends one such loop after a single read, and each must block with a scan error. The controls run the same inputs
# with no fault and must find the content.
run() {
	local terms repo list host out rc
	terms="${CASE_TMP}/terms.txt"
	write_synthetic_terms "${terms}"

	repo="${CASE_TMP}/repo"
	mkdir -p "${repo}" || return 1
	printf 'ordinary text\n' >"${repo}/clean.md"
	printf 'notes about %s\n' "${SYNTHETIC_TERM}" >"${repo}/term.md"
	# Assembled at run time, like the term set's own regular expression.
	host=$(printf 'synthetic-host-%s.invalid' 0007)
	printf 'reach %s now\n' "${host}" >"${repo}/host.md"
	write_inert_credential "${repo}/cred.md"

	# A file list of two entries; the second carries a literal term.
	list="${CASE_TMP}/inputs.list"
	printf '%s\0' "clean.md" "term.md" >"${list}"

	# Control: both entries are read, and the term is found in the second.
	out=$(cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" --file-list "${list}" 2>&1)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a file list whose second entry carries a term" || return 1

	# The file list ends after its first entry, so the second entry is never screened.
	out=$(
		arm_read_fault entry "" "" 2
		cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" \
			--file-list "${list}" 2>&1
	)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the file list ends early" || return 1
	assert_contains "blocked scan-error" "${out}" "file-list diagnostic" || return 1

	# Control: the term set's third line is the regular expression, and the host it matches is found.
	out=$(cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" --file "${repo}/host.md" 2>&1)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a regular-expression term" || return 1

	# The term set ends before its third line, so the regular expression is never loaded.
	out=$(
		arm_read_fault raw "" "" 3
		cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" \
			--file "${repo}/host.md" 2>&1
	)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the term set ends early" || return 1
	assert_contains "blocked scan-error" "${out}" "term-set diagnostic" || return 1

	# The screening pass ends before the regular-expression term, so no input is screened for it.
	out=$(
		arm_read_fault value screen_all_terms "" 2
		cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" \
			--file "${repo}/host.md" 2>&1
	)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the term loop of the screening pass ends early" || return 1
	assert_contains "blocked scan-error" "${out}" "term-loop diagnostic" || return 1

	# Control: the literal term matches term.md, and that file is listed as matched.
	out=$(cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" --file "${repo}/term.md" 2>&1)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a matched input" || return 1

	# The list of matched inputs ends before its only file, so that file is never read for line numbers.
	out=$(
		arm_read_fault file screen_all_terms "" 1
		cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" \
			--file "${repo}/term.md" 2>&1
	)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the matched-input list ends early" || return 1
	assert_contains "blocked scan-error" "${out}" "matched-list diagnostic" || return 1

	# The line-number list of that file ends before its only line, so the finding is never emitted.
	out=$(
		arm_read_fault n screen_all_terms "" 1
		cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" \
			--file "${repo}/term.md" 2>&1
	)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the line-number list ends early" || return 1
	assert_contains "blocked scan-error" "${out}" "line-list diagnostic" || return 1

	# Control: the scanner's record for the inert credential is a finding.
	out=$(cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" --file "${repo}/cred.md" 2>&1)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a credential the scanner finds" || return 1

	# The scanner's record list ends before its only record, so the credential finding is never emitted.
	out=$(
		arm_read_fault n credential_scan "" 1
		cd "${repo}" && "${PREFLIGHT}" --surface baseline --terms "${terms}" \
			--file "${repo}/cred.md" 2>&1
	)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the scanner record list ends early" || return 1
	assert_contains "blocked scan-error" "${out}" "scanner-record diagnostic" || return 1
}

run_case
