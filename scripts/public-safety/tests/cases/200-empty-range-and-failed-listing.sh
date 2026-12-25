# shellcheck shell=bash
# shellcheck source=scripts/public-safety/tests/lib.sh
source "${PUBLIC_SAFETY_ROOT:?set by the runner before it runs this case}/scripts/public-safety/tests/lib.sh"
: "${CASE_TMP:?set by the runner before it runs this case}"
: "${PUBLIC_SAFETY_ROOT:?set by the runner before it runs this case}"
# A pre-push range whose base and head name the same commit is empty: nothing is pushed, so there is nothing to screen
# and the gate must pass. Its per-commit loop must not treat the empty listing as one commit. A failing git rev-list on
# a non-empty range is still a scan error, because a range that cannot be listed was not screened.
run() {
	local repo bin real first second out rc
	repo="${CASE_TMP}/repo"
	bin="${CASE_TMP}/bin"
	mkdir -p "${repo}/scripts/public-safety" "${bin}" || return 1
	cp "${PUBLIC_SAFETY_ROOT}/scripts/public-safety/check.sh" \
		"${PUBLIC_SAFETY_ROOT}/scripts/public-safety/outbound-preflight.sh" \
		"${PUBLIC_SAFETY_ROOT}/scripts/public-safety/shape-terms.txt" \
		"${repo}/scripts/public-safety/" || return 1
	chmod +x "${repo}/scripts/public-safety/check.sh" "${repo}/scripts/public-safety/outbound-preflight.sh" || return 1
	real=$(command -v git) || return 1

	{
		git init -q "${repo}" &&
			printf 'ordinary text\n' >"${repo}/notes.md" &&
			git -C "${repo}" add -A &&
			git -C "${repo}" -c user.name=fixture -c user.email=fixture@example.invalid commit -q -m "first" &&
			first=$(git -C "${repo}" rev-parse HEAD) &&
			printf 'more ordinary text\n' >>"${repo}/notes.md" &&
			git -C "${repo}" add -A &&
			git -C "${repo}" -c user.name=fixture -c user.email=fixture@example.invalid commit -q -m "second" &&
			second=$(git -C "${repo}" rev-parse HEAD)
	} >/dev/null 2>&1 || {
		echo "    cannot build the fixture history" >&2
		return 1
	}

	# An empty range: base and head are the same commit.
	out=$(cd "${repo}" && RHINO_GATE_SURFACE=pre-push PUBLIC_SAFETY_BASE="${second}" \
		PUBLIC_SAFETY_HEAD="${second}" bash scripts/public-safety/check.sh 2>&1)
	rc=$?
	assert_exit 0 "${rc}" "exit code for an empty pre-push range" || return 1
	assert_contains "pre-push: clean" "${out}" "empty-range output" || return 1

	# A git that fails only the command whose words contain FAIL_MATCH, and passes every other call to the real git.
	cat >"${bin}/git" <<'EOF'
#!/usr/bin/env bash
case " $* " in
*" ${FAIL_MATCH} "*)
	printf 'injected producer failure\n' >&2
	exit 128
	;;
esac
exec "${REAL_GIT}" "$@"
EOF
	chmod +x "${bin}/git" || return 1

	# A failing rev-list on a non-empty range is a scan error, never a pass.
	out=$(cd "${repo}" && PATH="${bin}:${PATH}" REAL_GIT="${real}" FAIL_MATCH=rev-list RHINO_GATE_SURFACE=pre-push \
		PUBLIC_SAFETY_BASE="${first}" PUBLIC_SAFETY_HEAD="${second}" bash scripts/public-safety/check.sh 2>&1)
	rc=$?
	assert_exit 2 "${rc}" "exit code when git rev-list fails on a non-empty range" || return 1
	assert_contains "blocked scan-error" "${out}" "rev-list failure" || return 1
}

run_case
