# shellcheck shell=bash
# shellcheck source=scripts/public-safety/tests/lib.sh
source "${PUBLIC_SAFETY_ROOT:?set by the runner before it runs this case}/scripts/public-safety/tests/lib.sh"
: "${CASE_TMP:?set by the runner before it runs this case}"
: "${PREFLIGHT:?set by the runner before it runs this case}"
# A term set that is not there blocks. It never degrades to "scan what we can".
run() {
	local out rc
	out=$("${PREFLIGHT}" --surface commit --terms "${CASE_TMP}/does-not-exist.txt" \
		--text "an ordinary commit message" 2>&1)
	rc=$?
	assert_exit 2 "${rc}" "exit code for a missing term set" || return 1
	assert_contains "term set" "${out}" "diagnostic" || return 1
	assert_contains "blocked" "${out}" "diagnostic" || return 1
}

run_case
