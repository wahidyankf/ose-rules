#!/usr/bin/env bash
# The HIPPO consumer check passes on the repository's own files and fails, printing a FAIL: reason, when any assertion
# breaks or a search cannot run. Each case edits a copy in a directory this test creates.
set -euo pipefail

while IFS= read -r name; do
	unset "${name}"
done < <(git rev-parse --local-env-vars || true)
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_NOSYSTEM=1

repo=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/hippo-consumer.XXXXXX")
trap 'rm -rf -- "$work"' EXIT HUP INT TERM
fixture="${work}/repo"
failures=0
fail() {
	printf 'FAIL: %s\n' "$1" >&2
	failures=$((failures + 1))
}

# The searches run git and grep, so the test puts stubs ahead of them in PATH. Each stub runs the real tool
# unless a case asks it to fail. The real paths are resolved before PATH changes.
real_git=$(command -v git)
real_grep=$(command -v grep)
mkdir -p "${work}/bin"
cat >"${work}/bin/git" <<'STUB'
#!/usr/bin/env bash
# Test double: exits 2 for a git call whose argument holds STUB_GIT_FAIL, and otherwise runs the real git.
if [[ -n ${STUB_GIT_FAIL-} ]]; then
	for arg in "$@"; do
		if [[ ${arg} == *"${STUB_GIT_FAIL}"* ]]; then
			printf 'fatal: stub search failure\n' >&2
			exit 2
		fi
	done
fi
exec "${REAL_GIT}" "$@"
STUB
cat >"${work}/bin/grep" <<'STUB'
#!/usr/bin/env bash
# Test double: exits 2 for a grep -v when STUB_FILTER_FAIL is set, and otherwise runs the real grep.
if [[ -n ${STUB_FILTER_FAIL-} ]]; then
	for arg in "$@"; do
		if [[ ${arg} == -v ]]; then
			cat >/dev/null
			printf 'grep: stub filter failure\n' >&2
			exit 2
		fi
	done
fi
exec "${REAL_GREP}" "$@"
STUB
chmod +x "${work}/bin/git" "${work}/bin/grep"

# The files the check reads. Each fixture gets a copy of each one, unchanged.
consumer_files=(
	'.gitignore'
	'AGENTS.md'
	'README.md'
	'hippo'
	'hippo.identity.json'
	'hippo.local.json.example'
	'hippo.lock'
	'package.json'
	'repo-governance/development/workflow/integration-path.md'
	'repo-governance/development/workflow/resource-aware-development.md'
)
reset_fixture() {
	stub_git_fail=''
	stub_filter_fail=''
	rm -rf -- "${fixture}"
	mkdir -p "${fixture}/scripts" "${fixture}/repo-governance/development/workflow" "${fixture}/.github/workflows" "${fixture}/.husky"
	cp "${repo}/scripts/check-hippo-consumer.sh" "${fixture}/scripts/"
	local name
	for name in "${consumer_files[@]}"; do
		cp "${repo}/${name}" "${fixture}/${name}"
	done
	printf 'name: synthetic\n' >"${fixture}/.github/workflows/ci.yml"
	printf 'synthetic\n' >"${fixture}/.husky/pre-commit"
	git init -q "${fixture}"
	git -C "${fixture}" add -A
}
status=0
run_check() {
	status=0
	PATH="${work}/bin:${PATH}" REAL_GIT="${real_git}" REAL_GREP="${real_grep}" \
		STUB_GIT_FAIL="${stub_git_fail}" STUB_FILTER_FAIL="${stub_filter_fail}" \
		bash "${fixture}/scripts/check-hippo-consumer.sh" >"${work}/stdout" 2>"${work}/stderr" || status=$?
}
# mutate FILE OLD [NEW]: replaces every OLD in a fixture file with NEW, and fails the test when OLD is not there.
mutate() {
	local content replaced
	content=$(<"${fixture}/$1")
	replaced=${content//"$2"/"${3-removed}"}
	[[ ${replaced} != "${content}" ]] || fail "the phrase \`$2\` is not in $1"
	printf '%s\n' "${replaced}" >"${fixture}/$1"
}
# refused CASE REASON: the check must fail, and print a FAIL: line that contains REASON.
refused() {
	run_check
	[[ ${status} != 0 ]] || fail "$1: the check passed"
	grep -Fq -- 'FAIL: ' "${work}/stderr" || fail "$1: no FAIL: reason was printed"
	grep -Fq -- "$2" "${work}/stderr" || fail "$1: the reason does not contain \`$2\`"
}

reset_fixture
run_check
if [[ ${status} != 0 ]]; then
	cat "${work}/stderr" >&2
	fail "the repository's own files do not pass"
fi
grep -Fq 'PASS' "${work}/stdout" || fail 'the passing check does not print PASS'

reset_fixture
mutate hippo.identity.json '"schemaVersion": 1' '"schemaVersion": 2'
refused 'identity schema' 'hippo.identity.json does not declare'

reset_fixture
mutate hippo.local.json.example '"heavy": {' '"heavier": {'
refused 'local example tiers' 'hippo.local.json.example does not declare'

reset_fixture
mutate hippo.lock 'version=v' 'version=x'
refused 'lock version' 'does not pin a version'

reset_fixture
mutate hippo.lock 'commit=' 'commit=x'
refused 'lock commit' 'does not pin a 40-character commit'

reset_fixture
mutate hippo HIPPO_DEFAULT_IDENTITY HIPPO_OTHER_IDENTITY
refused 'hippo identity variable' 'the hippo script does not name HIPPO_DEFAULT_IDENTITY'

reset_fixture
mutate hippo '--path-format=absolute --git-common-dir' '--git-common-dir'
refused 'hippo common directory' 'does not resolve the common Git directory'

reset_fixture
mutate .gitignore 'worktrees/' 'scratch/'
refused 'worktrees ignored' 'does not ignore the worktrees/ directory'

reset_fixture
mutate repo-governance/development/workflow/integration-path.md '{repository location}/worktrees/<task>' 'elsewhere'
refused 'integration path' 'integration-path.md does not state'

for phrase in "exit \`124\`" "schema-1 \`never-started\` receipt" "exit \`125\`" 'never retry blindly' \
	'namespaced reason on stderr' 'read the Hippo repository at the commit' "in \`hippo.lock\`, then align" \
	'worktree-local wrapper' './hippo status' '30 days'; do
	reset_fixture
	mutate repo-governance/development/workflow/resource-aware-development.md "${phrase}"
	refused "without \`${phrase}\`" "does not state ${phrase}"
done

reset_fixture
mutate package.json '"format": "oxfmt --write ."' '"format": "oxfmt --check ."'
refused 'format script' 'package.json does not set the format script'

reset_fixture
mutate package.json 'scripts/check-complete.sh' 'scripts/check-other.sh'
refused 'check:complete script' 'package.json does not run'

reset_fixture
mutate AGENTS.md './rhino harness adapters generate' './rhino harness adapters list'
refused 'AGENTS adapter generation' 'AGENTS.md does not name'

reset_fixture
mutate README.md './rhino harness adapters validate' './rhino harness adapters check'
refused 'README adapter validation' 'README.md does not name'

reset_fixture
printf 'Run ./rhino gate run --surface ci.\n' >>"${fixture}/README.md"
refused 'CI surface named by a document' 'directly: README.md'

reset_fixture
printf 'gate run --surface ci\n' >>"${fixture}/.husky/pre-commit"
refused 'CI surface run by a hook' 'directly: .husky/pre-commit'

reset_fixture
rm -rf -- "${fixture}/.husky"
refused 'a search that cannot run' 'could not run (grep status 2)'

reset_fixture
stub_git_fail='--class (ephemeral'
refused 'a HIPPO tier search that cannot run' 'missing --resource-tier could not run (git grep status 2)'

reset_fixture
stub_filter_fail=1
refused 'a HIPPO tier filter that cannot run' 'missing --resource-tier could not run (grep status 2)'

reset_fixture
# The probe is assembled from fragments, so this file never holds the text the HIPPO searches forbid.
printf '%s %s %s %s -- true\n' './hippo' 'run' '--class' 'service' >>"${fixture}/README.md"
refused 'a HIPPO command without --resource-tier' 'HIPPO commands missing --resource-tier'

reset_fixture
printf '%s %s %s %s --resource-tier light -- npm test\n' './hippo' 'run' '--class' 'ephemeral' >>"${fixture}/README.md"
refused 'a HIPPO command double-guarding npm test' 'HIPPO commands double-guard package scripts'

reset_fixture
stub_git_fail='npm (run|test)'
refused 'a double-guard search that cannot run' 'double-guarding package scripts could not run (git grep status 2)'

if ((failures > 0)); then
	printf 'HIPPO consumer check test: %s failure(s)\n' "${failures}" >&2
	exit 1
fi
printf 'HIPPO consumer check test: all cases pass\n'
