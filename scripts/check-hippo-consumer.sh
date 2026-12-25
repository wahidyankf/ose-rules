#!/usr/bin/env bash
# Verify the catalog's own HIPPO consumer and contained-worktree rule.
set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

# failed REASON: prints a FAIL line that names the reason, and stops the check.
failed() {
	printf 'FAIL: %s\n' "$1" >&2
	exit 1
}

# states FILE PHRASE: the file must hold the phrase as fixed text, or the check fails and names both.
states() {
	grep -Fq -- "$2" "$1" || failed "${1#"${repo_root}/"} does not state $2"
}

jq -e '.schemaVersion == 1 and .source == "ose-rules"' "${repo_root}/hippo.identity.json" >/dev/null ||
	failed 'hippo.identity.json does not declare schemaVersion 1 and source ose-rules'
jq -e '.schemaVersion == 3 and .coordination.tiers.light and .coordination.tiers.standard and .coordination.tiers.heavy' \
	"${repo_root}/hippo.local.json.example" >/dev/null ||
	failed 'hippo.local.json.example does not declare schemaVersion 3 with the light, standard, and heavy tiers'
grep -Eq '^version=v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' "${repo_root}/hippo.lock" ||
	failed 'hippo.lock does not pin a version as vMAJOR.MINOR.PATCH'
grep -Eq '^commit=[0-9a-f]{40}$' "${repo_root}/hippo.lock" ||
	failed 'hippo.lock does not pin a 40-character commit'
grep -Fq 'HIPPO_DEFAULT_IDENTITY' "${repo_root}/hippo" ||
	failed 'the hippo script does not name HIPPO_DEFAULT_IDENTITY'
grep -Fq -- '--path-format=absolute --git-common-dir' "${repo_root}/hippo" ||
	failed 'the hippo script does not resolve the common Git directory with --path-format=absolute --git-common-dir'
grep -Eq '^/?worktrees/$' "${repo_root}/.gitignore" ||
	failed '.gitignore does not ignore the worktrees/ directory'
states "${repo_root}/repo-governance/development/workflow/integration-path.md" '{repository location}/worktrees/<task>'
resource_rule="${repo_root}/repo-governance/development/workflow/resource-aware-development.md"
states "${resource_rule}" "exit \`124\`"
states "${resource_rule}" "schema-1 \`never-started\` receipt"
states "${resource_rule}" "exit \`125\`"
states "${resource_rule}" 'never retry blindly'
states "${resource_rule}" 'namespaced reason on stderr'
states "${resource_rule}" 'read the Hippo repository at the commit'
states "${resource_rule}" "in \`hippo.lock\`, then align"
states "${resource_rule}" 'worktree-local wrapper'
states "${resource_rule}" './hippo status'
states "${resource_rule}" '30 days'

# The search for HIPPO run commands that lack --resource-tier. Status 1 means no command matched; a status above 1 means
# the search itself failed, so the check fails rather than reading it as no match.
tier_status=0
tier_hits=$(git -C "${repo_root}" grep -n -E \
	'\./hippo run --class (ephemeral|service|transactional)' -- \
	. ':(exclude)scripts/worktree-layout-audit.sh' \
	':(exclude)scripts/check-hippo-consumer.sh') || tier_status=$?
case "${tier_status}" in
0) ;;
1) tier_hits='' ;;
*)
	failed "the search for HIPPO commands missing --resource-tier could not run (git grep status ${tier_status})"
	;;
esac

# The filter keeps the hits that lack --resource-tier. Status 1 means every hit carries it; a status above 1 means the
# filter itself failed.
tier_findings=''
if [[ -n "${tier_hits}" ]]; then
	filter_status=0
	tier_findings=$(printf '%s\n' "${tier_hits}" | grep -v -- '--resource-tier') || filter_status=$?
	case "${filter_status}" in
	0 | 1) ;;
	*)
		failed "the filter for HIPPO commands missing --resource-tier could not run (grep status ${filter_status})"
		;;
	esac
fi
if [[ -n "${tier_findings}" ]]; then
	printf 'FAIL: HIPPO commands missing --resource-tier:\n%s\n' "${tier_findings}" >&2
	exit 1
fi

# The search for HIPPO commands that double-guard package scripts. Status 1 means no command matched; a status above 1
# means the search itself failed.
nested_status=0
nested_findings=$(git -C "${repo_root}" grep -n -E \
	'\./hippo run .*-- (rtk )?npm (run|test)( |$)' -- \
	. ':(exclude)scripts/worktree-layout-audit.sh' \
	':(exclude)scripts/check-hippo-consumer.sh') || nested_status=$?
case "${nested_status}" in
0)
	printf 'FAIL: HIPPO commands double-guard package scripts:\n%s\n' "${nested_findings}" >&2
	exit 1
	;;
1) ;;
*)
	failed "the search for HIPPO commands double-guarding package scripts could not run (git grep status ${nested_status})"
	;;
esac

jq -e '
  .scripts.format == "oxfmt --write ."
' "${repo_root}/package.json" >/dev/null ||
	failed 'package.json does not set the format script to oxfmt --write .'
jq -e '
  .scripts["check:complete"] | contains("./hippo run --class ephemeral --resource-tier heavy") and contains("scripts/check-complete.sh")
' "${repo_root}/package.json" >/dev/null ||
	failed 'package.json does not run scripts/check-complete.sh under the heavy ephemeral HIPPO class'
grep -Fq './rhino harness adapters generate' "${repo_root}/AGENTS.md" ||
	failed 'AGENTS.md does not name ./rhino harness adapters generate'
grep -Fq './rhino harness adapters validate' "${repo_root}/README.md" ||
	failed 'README.md does not name ./rhino harness adapters validate'

# No file may run the CI surface directly, because the declared gate entries carry that selection. Status 1 means no
# file matched; a status above 1 means the search itself failed, so the check fails rather than reading it as no match.
ci_status=0
ci_hits=$(grep -R -l -F -- 'gate run --surface ci' \
	"${repo_root}/.github" "${repo_root}/.husky" "${repo_root}/package.json" "${repo_root}/AGENTS.md" "${repo_root}/README.md") ||
	ci_status=$?
case "${ci_status}" in
0)
	ci_names=${ci_hits//"${repo_root}/"/}
	failed "these files run 'gate run --surface ci' directly: ${ci_names//$'\n'/ }"
	;;
1) ;;
*)
	failed "the search for 'gate run --surface ci' could not run (grep status ${ci_status})"
	;;
esac

printf '%s\n' 'HIPPO consumer and worktree containment: PASS'
