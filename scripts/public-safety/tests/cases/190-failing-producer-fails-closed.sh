# shellcheck shell=bash
# shellcheck source=scripts/public-safety/tests/lib.sh
source "${PUBLIC_SAFETY_ROOT:?set by the runner before it runs this case}/scripts/public-safety/tests/lib.sh"
: "${CASE_TMP:?set by the runner before it runs this case}"
: "${PUBLIC_SAFETY_ROOT:?set by the runner before it runs this case}"
: "${SYNTHETIC_TERM:?set by the runner before it runs this case}"
# The gate's inputs come from git: `git ls-files` lists the tracked tree, `git diff --cached` the staged
# additions, and `git log` the head message. A producer that exits non-zero leaves the scan with fewer inputs,
# and a pass over fewer inputs is a pass over less than the outbound material. Each failure must end the scan as
# a scan error (exit 2), never as a clean pass.
run() {
	local bin real leaking clean out rc leak
	real=$(command -v git) || return 1
	bin="${CASE_TMP}/bin"
	mkdir -p "${bin}" || return 1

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

	# The leak is assembled at run time, so no literal prohibited shape appears in this file.
	leak=$(printf '/%s/%s/%s' home fixture-user notes) || return 1

	leaking="${CASE_TMP}/leaking"
	clean="${CASE_TMP}/clean"
	fixture "${leaking}" "notes kept at ${leak}" || {
		echo "    cannot build the leaking fixture" >&2
		return 1
	}
	fixture "${clean}" "ordinary text" || {
		echo "    cannot build the clean fixture" >&2
		return 1
	}

	# Control: a working git finds the committed leak, so the input really is screened.
	out=$(scan "${leaking}" pre-commit unused-word)
	rc=$?
	assert_exit 1 "${rc}" "control exit code for a committed leak" || return 1

	# A failing tracked-tree listing hides the committed leak, so it must be a scan error, not a pass.
	out=$(scan "${leaking}" pre-commit ls-files)
	rc=$?
	assert_exit 2 "${rc}" "exit code when git ls-files fails" || return 1
	assert_contains "blocked scan-error" "${out}" "ls-files failure" || return 1

	# Control: a clean tree with a working git passes.
	out=$(scan "${clean}" pre-commit unused-word)
	rc=$?
	assert_exit 0 "${rc}" "control exit code for a clean tree" || return 1

	# A failing staged-diff listing is an unread change, so it must not pass.
	out=$(scan "${clean}" pre-commit --cached)
	rc=$?
	assert_exit 2 "${rc}" "exit code when git diff --cached fails" || return 1

	# A failing head-message read on main must not pass with an empty message.
	out=$(scan "${clean}" main log)
	rc=$?
	assert_exit 2 "${rc}" "exit code when git log fails on main" || return 1
	assert_contains "blocked scan-error" "${out}" "git log failure" || return 1

	# An unreadable term-screening program would screen nothing and report clean. The producer is shadowed through
	# PATH for its no-argument form only, so the other cat calls the scanner makes still run. The planted term must
	# never reach the output.
	local real_cat shadow planted terms preflight
	real_cat=$(command -v cat) || return 1
	shadow="${CASE_TMP}/shadow"
	mkdir -p "${shadow}" || return 1
	cat >"${shadow}/cat" <<'EOF'
#!/usr/bin/env bash
[[ $# -eq 0 ]] && exit 1
exec "${REAL_CAT}" "$@"
EOF
	chmod +x "${shadow}/cat" || return 1
	preflight="${PUBLIC_SAFETY_ROOT}/scripts/public-safety/outbound-preflight.sh"
	planted="${CASE_TMP}/planted.md"
	terms="${CASE_TMP}/terms.tsv"
	printf 'notes kept at %s\n' "${SYNTHETIC_TERM}" >"${planted}" || return 1
	write_synthetic_terms "${terms}" || return 1
	out=$(REAL_CAT="${real_cat}" PATH="${shadow}:${PATH}" bash "${preflight}" \
		--surface commit --file "${planted}" --terms "${terms}" 2>&1)
	rc=$?
	assert_exit 2 "${rc}" "exit code when the term-screening program cannot be read" || return 1
	assert_contains "blocked scan-error" "${out}" "unreadable term-screening program" || return 1
	assert_absent "${SYNTHETIC_TERM}" "${out}" "scan error output" || return 1
}

# fixture <dir> <line>: a committed repository holding the gate's scripts and one document.
fixture() {
	local dir=$1 line=$2
	mkdir -p "${dir}/scripts/public-safety" "${dir}/docs" || return 1
	cp "${PUBLIC_SAFETY_ROOT}/scripts/public-safety/check.sh" \
		"${PUBLIC_SAFETY_ROOT}/scripts/public-safety/outbound-preflight.sh" \
		"${PUBLIC_SAFETY_ROOT}/scripts/public-safety/shape-terms.txt" \
		"${dir}/scripts/public-safety/" || return 1
	chmod +x "${dir}/scripts/public-safety/check.sh" "${dir}/scripts/public-safety/outbound-preflight.sh" || return 1
	printf '%s\n' "${line}" >"${dir}/docs/notes.md" || return 1
	(
		cd "${dir}" &&
			git init -q &&
			git add -A &&
			git -c user.name=fixture -c user.email=fixture@example.invalid commit -q -m fixture
	)
}

# scan <repo> <surface> <FAIL_MATCH>: runs the gate in the repository with the injected git first on PATH.
scan() {
	(
		cd "$1" &&
			PATH="${bin}:${PATH}" REAL_GIT="${real}" FAIL_MATCH="$3" RHINO_GATE_SURFACE="$2" \
				bash scripts/public-safety/check.sh 2>&1
	)
}

run_case
