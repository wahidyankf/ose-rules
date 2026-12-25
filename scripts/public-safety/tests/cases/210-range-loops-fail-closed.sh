# shellcheck shell=bash
# shellcheck source=scripts/public-safety/tests/lib.sh
source "${PUBLIC_SAFETY_ROOT:?set by the runner before it runs this case}/scripts/public-safety/tests/lib.sh"
: "${CASE_TMP:?set by the runner before it runs this case}"
: "${PUBLIC_SAFETY_ROOT:?set by the runner before it runs this case}"
# Every loop that reads a list a scan depends on must read all of it. A commit list or a change list that ends early,
# a change list cut short, or a path list that is never read would let the gate report clean over content it never
# screened. Each fault below does one of those things, and each must block with a scan error. The controls run the same
# history with no fault and must find the leaked content.
run() {
	local repo bin home_path real_git base leak_head three_head out rc
	repo="${CASE_TMP}/repo"
	bin="${CASE_TMP}/bin"
	mkdir -p "${repo}/scripts/public-safety" "${bin}" || return 1
	cp "${PUBLIC_SAFETY_ROOT}/scripts/public-safety/check.sh" \
		"${PUBLIC_SAFETY_ROOT}/scripts/public-safety/outbound-preflight.sh" \
		"${PUBLIC_SAFETY_ROOT}/scripts/public-safety/shape-terms.txt" \
		"${repo}/scripts/public-safety/" || return 1
	chmod +x "${repo}/scripts/public-safety/check.sh" "${repo}/scripts/public-safety/outbound-preflight.sh" || return 1
	real_git=$(command -v git) || return 1

	# Assembled at run time so this file never carries the shape it tests.
	home_path=$(printf '/%s/%s/notes' Users fixtureuser)

	fixture_commit() {
		git -C "${repo}" add -A &&
			git -C "${repo}" -c user.name=fixture -c user.email=fixture@example.invalid commit -q -m "$1"
	}

	{
		git init -q "${repo}" &&
			printf 'base\n' >"${repo}/notes.md" &&
			fixture_commit "base" &&
			base=$(git -C "${repo}" rev-parse HEAD) &&
			printf 'base\nordinary edit\n' >"${repo}/notes.md" &&
			fixture_commit "ordinary edit" &&
			printf 'kept\n%s\n' "${home_path}" >"${repo}/leak.md" &&
			fixture_commit "add leak" &&
			leak_head=$(git -C "${repo}" rev-parse HEAD) &&
			printf 'ordinary\n' >"${repo}/a.md" &&
			printf 'kept\n%s\n' "${home_path}" >"${repo}/z.md" &&
			fixture_commit "add two files" &&
			three_head=$(git -C "${repo}" rev-parse HEAD)
	} >/dev/null 2>&1 || {
		echo "    cannot build the fixture history" >&2
		return 1
	}

	# Control: the commit that adds the path is in the range, so the range is a finding.
	out=$(cd "${repo}" && RHINO_GATE_SURFACE=pre-push PUBLIC_SAFETY_BASE="${base}" PUBLIC_SAFETY_HEAD="${leak_head}" \
		bash scripts/public-safety/check.sh 2>&1)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a range that adds the path" || return 1

	# The commit list ends after its first commit, so the commit that adds the path is never screened.
	out=$(
		arm_read_fault commit add_range_history "" 2
		cd "${repo}" && RHINO_GATE_SURFACE=pre-push \
			PUBLIC_SAFETY_BASE="${base}" PUBLIC_SAFETY_HEAD="${leak_head}" bash scripts/public-safety/check.sh 2>&1
	)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the commit list ends early" || return 1
	assert_contains "blocked scan-error" "${out}" "commit-list diagnostic" || return 1

	# Control: the second file of the last commit carries the path, so the commit is a finding.
	out=$(cd "${repo}" && RHINO_GATE_SURFACE=pre-push PUBLIC_SAFETY_BASE="${leak_head}" PUBLIC_SAFETY_HEAD="${three_head}" \
		bash scripts/public-safety/check.sh 2>&1)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a commit whose second file carries the path" || return 1

	# The change list ends after the first file of that commit, so the second file is never screened.
	out=$(
		arm_read_fault status add_range_history "" 2
		cd "${repo}" && RHINO_GATE_SURFACE=pre-push \
			PUBLIC_SAFETY_BASE="${leak_head}" PUBLIC_SAFETY_HEAD="${three_head}" bash scripts/public-safety/check.sh 2>&1
	)
	rc=$?
	assert_exit 2 "${rc}" "exit code when a commit's change list ends early" || return 1
	assert_contains "blocked scan-error" "${out}" "change-list diagnostic" || return 1

	# The change list is cut to a status with no record after it, which is a truncated record, not an empty one.
	cat >"${bin}/git" <<'EOF'
#!/usr/bin/env bash
# Cuts one command's output to its first byte, leaving a status with no record after it.
case " $* " in
*" ${FAULT_MATCH} "*)
	"${REAL_GIT}" "$@" | head -c 1
	exit 0
	;;
esac
exec "${REAL_GIT}" "$@"
EOF
	chmod +x "${bin}/git" || return 1
	out=$(cd "${repo}" && PATH="${bin}:${PATH}" REAL_GIT="${real_git}" FAULT_MATCH=--name-status \
		RHINO_GATE_SURFACE=pre-push PUBLIC_SAFETY_BASE="${leak_head}" PUBLIC_SAFETY_HEAD="${three_head}" \
		bash scripts/public-safety/check.sh 2>&1)
	rc=$?
	assert_exit 2 "${rc}" "exit code for a change list truncated mid-record" || return 1
	assert_contains "blocked scan-error" "${out}" "truncated change-list diagnostic" || return 1

	# Control: the tracked tree carries the path, so the main surface is a finding.
	out=$(cd "${repo}" && RHINO_GATE_SURFACE=main bash scripts/public-safety/check.sh 2>&1)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a tracked file carrying the path" || return 1

	# The tracked-path list is never read, so no path is screened and the surface must not report clean.
	out=$(
		arm_read_fault f add_paths add_tracked_tree 1
		cd "${repo}" && RHINO_GATE_SURFACE=main bash scripts/public-safety/check.sh 2>&1
	)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the tracked-path list is never read" || return 1
	assert_contains "blocked scan-error" "${out}" "path-list diagnostic" || return 1
}

run_case
