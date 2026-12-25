#!/usr/bin/env bash
# The loop reads git's list of local variables to unset them. git's exit status is not checked: a listing
# that fails leaves nothing to unset, so the loop has no effect rather than aborting the run.
# ==============================================================================
# run.sh — the public-safety wrapper's own test suite
# ==============================================================================
# Usage: bash scripts/public-safety/tests/run.sh [case-name-fragment ...]
#
# Every case is a file in cases/ that defines a `run` function and ends by
# calling run_case from lib.sh. The harness runs each case as its own bash
# program and gives it a private temporary directory. A case passes only when
# its program exits 0 and run_case has recorded that run returned 0; the suite
# fails if any case fails. Cases never read the real term set's contents and
# never echo a term, so the suite's own output is safe to paste anywhere.
# ==============================================================================

set -uo pipefail

# A Git hook hands its repository's location to every child process: a hook in
# a linked worktree exports GIT_DIR, and pre-commit adds GIT_INDEX_FILE. Cases
# build fixture repositories, and under those variables every fixture command
# would reach the repository whose hook started the suite instead. Drop each
# variable Git itself names as repository-local before any case runs.
while IFS= read -r variable; do
	unset "${variable}"
done < <(git rev-parse --local-env-vars 2>/dev/null || true)

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH='' cd -- "${here}/../../.." && pwd)
export PUBLIC_SAFETY_ROOT="${root}"
export PREFLIGHT="${root}/scripts/public-safety/outbound-preflight.sh"

pass=0
fail=0
failed_names=()

# The helpers live in lib.sh beside this file, and each case sources it for
# itself. A missing or unreadable lib.sh stops the suite with status 2 here:
# cases must never run without their helpers. The runner does not source it, so
# the runner's own state holds no helper.
[[ -r "${here}/lib.sh" ]] || {
	echo "run.sh: cannot read ${here}/lib.sh" >&2
	exit 2
}

shopt -s nullglob
cases=("${here}"/cases/*.sh)
shopt -u nullglob

if [[ ${#cases[@]} -eq 0 ]]; then
	echo "run.sh: no cases found under ${here}/cases" >&2
	exit 2
fi

for case_file in "${cases[@]}"; do
	name=$(basename "${case_file}" .sh)
	if [[ $# -gt 0 ]]; then
		matched=0
		for want in "$@"; do
			[[ "${name}" == *"${want}"* ]] && matched=1
		done
		[[ ${matched} -eq 1 ]] || continue
	fi

	# Fresh state per case: a temporary directory outside the repository, and a
	# fresh synthetic term so no value survives from one case into the next.
	CASE_TMP=$(mktemp -d "${TMPDIR:-/tmp}/public-safety-test.XXXXXX")
	# run_case creates this file only after the case's run returns 0; lib.sh owns that step.
	CASE_RUN_MARKER="${CASE_TMP}/run-returned-zero"
	SYNTHETIC_TERM="zz-synthetic-private-${RANDOM}${RANDOM}"
	export CASE_TMP CASE_RUN_MARKER SYNTHETIC_TERM

	echo "  ${name}"
	# Each case runs as its own bash program under the options this suite has always
	# used. A case cannot change this runner's state, and each one starts from the
	# runner's environment with no helper from another case.
	rc=0
	bash -uo pipefail "${case_file}" || rc=$?
	if [[ ${rc} -eq 0 && -f "${CASE_RUN_MARKER}" ]]; then
		pass=$((pass + 1))
	else
		if [[ ${rc} -eq 0 ]]; then
			echo "    exited 0 without run_case recording that run returned 0" >&2
		fi
		fail=$((fail + 1))
		failed_names+=("${name}")
	fi
	rm -rf "${CASE_TMP}"
done

echo
echo "public-safety tests: ${pass} passed, ${fail} failed"
if [[ ${fail} -gt 0 ]]; then
	printf 'failed: %s\n' "${failed_names[*]}" >&2
	exit 1
fi
exit 0
