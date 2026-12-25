#!/usr/bin/env bash
# git's status is not checked in the loop below: a failed listing yields no files, and the empty-list check
# after it fails closed with exit 2.
# Lint and format-check every tracked shell file with the pinned ShellCheck and shfmt (contract rule C16).
# A linter that drifts between machines turns its warnings into noise, so the
# version is checked before anything is linted, and any other version fails
# closed rather than linting with a different rule set.
set -euo pipefail

pinned_version="0.11.0"
pinned_shfmt_version="3.14.1"

command -v shfmt >/dev/null 2>&1 || {
	printf '%s\n' "check-shell-lint.sh: shfmt is not installed; install shfmt ${pinned_shfmt_version}" >&2
	exit 2
}

command -v shellcheck >/dev/null 2>&1 || {
	printf '%s\n' "check-shell-lint.sh: shellcheck is not installed; install ShellCheck ${pinned_version}" >&2
	exit 2
}

# The version line is the only part of `shellcheck --version` this check reads.
installed_version=$(shellcheck --version | sed -n 's/^version: //p')
if [[ "${installed_version}" != "${pinned_version}" ]]; then
	printf 'check-shell-lint.sh: ShellCheck %s is required, found %s\n' \
		"${pinned_version}" "${installed_version:-none}" >&2
	exit 2
fi

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "${repo_root}"

# A shell file is one whose name ends in .sh, or whose first line is a bash or
# sh shebang. The shebang rule reaches the extensionless wrappers (hippo, rhino,
# ferret) and the Git hooks in .husky. Fixtures are byte-identical corpora that
# other repositories verify by digest, so they are never linted here.
shell_files=()
while IFS= read -r -d '' path; do
	case "${path}" in
	specs/fixtures/*) continue ;;
	*.sh)
		shell_files+=("${path}")
		continue
		;;
	*) ;;
	esac
	[[ -f "${path}" ]] || continue
	first_line=$(head -n 1 -- "${path}" || true)
	if [[ "${first_line}" =~ ^#!.*[[:space:]/](ba)?sh([[:space:]]|$) ]]; then
		shell_files+=("${path}")
	fi
done < <(git ls-files -z || true)

# An empty list would pass vacuously, so it fails closed instead.
if [[ ${#shell_files[@]} -eq 0 ]]; then
	printf '%s\n' 'check-shell-lint.sh: no tracked shell files were found' >&2
	exit 2
fi

# The version line is the only part of `shfmt --version` this check reads.
installed_shfmt_version=$(shfmt --version)
if [[ "${installed_shfmt_version}" != "v${pinned_shfmt_version}" ]]; then
	printf 'check-shell-lint.sh: shfmt %s is required, found %s\n' \
		"${pinned_shfmt_version}" "${installed_shfmt_version:-none}" >&2
	exit 2
fi

# shell_dialect <path>: prints the dialect the file declares, sh or bash, or unknown. A "# shellcheck shell=" directive
# wins over the shebang, because ShellCheck reads the directive first.
shell_dialect() {
	local path=$1 directive first_line
	directive=$(grep -m 1 -E '^# shellcheck shell=(sh|bash)[[:space:]]*$' -- "${path}" || true)
	if [[ -n "${directive}" ]]; then
		directive=${directive##*shell=}
		printf '%s\n' "${directive%%[[:space:]]*}"
		return 0
	fi
	first_line=$(head -n 1 -- "${path}")
	if [[ "${first_line}" =~ ^#!.*[[:space:]/]sh([[:space:]]|$) ]]; then
		printf 'sh\n'
	elif [[ "${first_line}" =~ ^#!.*[[:space:]/]bash([[:space:]]|$) ]]; then
		printf 'bash\n'
	else
		printf 'unknown\n'
	fi
}

# Each file is linted in the dialect it declares. A POSIX sh file linted as bash passes with [[ ]], which dash reads as
# an unknown command, so the dialect must match the shell that runs the file.
sh_files=()
bash_files=()
for path in "${shell_files[@]}"; do
	dialect=$(shell_dialect "${path}")
	case "${dialect}" in
	sh) sh_files+=("${path}") ;;
	bash) bash_files+=("${path}") ;;
	*)
		printf 'check-shell-lint.sh: cannot tell the dialect of %s\n' "${path}" >&2
		exit 2
		;;
	esac
done

# ShellCheck runs at every severity with each optional check enabled, so no finding is hidden by default.
# A failing ShellCheck run stops the script here with its own status. shfmt -d names every file it would
# rewrite and exits non-zero when there is one.
if [[ ${#sh_files[@]} -gt 0 ]]; then
	shellcheck --shell=sh --severity=style --enable=all "${sh_files[@]}"
	shfmt -d -ln posix -- "${sh_files[@]}"
fi
if [[ ${#bash_files[@]} -gt 0 ]]; then
	shellcheck --shell=bash --severity=style --enable=all "${bash_files[@]}"
	shfmt -d -ln bash -- "${bash_files[@]}"
fi
