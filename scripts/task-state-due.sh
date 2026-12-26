#!/usr/bin/env bash
# Reports the task state folders under local-tmp that are due for compaction, and nothing else. A folder qualifies when
# it holds HANDOFF.md, PROGRESS.md, or progress.md and a state file in it changed within the window. It is due when a
# state file has more lines than the line limit, or when its state lines exceed the newest archive/<stamp>--lines-after
# count by the growth limit or more; that count is zero when there is no valid record. The check reads line counts and
# modification times only, never prints a file's contents, never writes inside local-tmp, follows no link, and always
# exits 0, so a hook that runs it never blocks anything.
#
# Usage: task-state-due.sh [--event NAME] [--throttled]
#   --event NAME  print one JSON object whose hookSpecificOutput.additionalContext carries the report for hook NAME.
#                 Without it, the report is plain lines.
#   --throttled   report each folder at most once per throttle window. The marker lives under TMPDIR, outside the
#                 repository, in a directory this user owns; without a usable marker directory nothing is reported.
#
# Environment overrides, read by the tests: TASK_STATE_LINE_LIMIT (1000), TASK_STATE_GROWTH_LINES (200),
# TASK_STATE_WINDOW_MINUTES (1440), TASK_STATE_THROTTLE_SECONDS (1800). A value that is not a whole number is ignored.
set -euo pipefail
export LC_ALL=C

# whole_number VALUE DEFAULT: prints VALUE read as decimal when it is a whole number of up to 15 digits, otherwise DEFAULT.
whole_number() {
	if [[ $1 =~ ^[0-9]{1,15}$ ]]; then
		printf '%s\n' "$((10#$1))"
	else
		printf '%s\n' "$2"
	fi
}

line_limit=$(whole_number "${TASK_STATE_LINE_LIMIT:-}" 1000)
growth_lines=$(whole_number "${TASK_STATE_GROWTH_LINES:-}" 200)
window_minutes=$(whole_number "${TASK_STATE_WINDOW_MINUTES:-}" 1440)
throttle_seconds=$(whole_number "${TASK_STATE_THROTTLE_SECONDS:-}" 1800)
# folder_reasons sets reasons_text to the reasons a folder is due, and reasons_failed to yes when a file was unreadable.
reasons_text=""
reasons_failed=no
# throttle_verdict is set by throttle_allows: yes when the folder may be reported now.
throttle_verdict=no

# json_string TEXT: prints TEXT as a JSON string literal.
json_string() {
	local text=$1
	text=${text//\\/\\\\}
	text=${text//\"/\\\"}
	text=${text//$'\n'/\\n}
	text=${text//$'\t'/\\t}
	text=${text//$'\r'/\\r}
	printf '"%s"' "${text}"
}

# folder_reasons FOLDER: sets reasons_text to one line per reason the state folder is due, and leaves it empty when the
# folder is not due. Links are never followed.
folder_reasons() {
	local folder=$1 name path count found total=0 over="" recent=no has_handoff=no
	local archive="${folder}/archive" newest="" value have_record=no baseline=0 delta text
	local -a state_files=(GOAL.md TODO.md DECISIONS.md PROGRESS.md HANDOFF.md progress.md)
	reasons_text=""
	reasons_failed=no

	# A folder with no handoff or progress file is not a task's state folder.
	for name in HANDOFF.md PROGRESS.md progress.md; do
		if [[ -f ${folder}/${name} && ! -L ${folder}/${name} ]]; then
			has_handoff=yes
		fi
	done
	if [[ ${has_handoff} != yes ]]; then
		return 0
	fi
	# The folder is in scope only while one of its state files changed within the window.
	for name in "${state_files[@]}"; do
		path="${folder}/${name}"
		if [[ -f ${path} && ! -L ${path} ]]; then
			found=$(find "${path}" -mmin -"${window_minutes}" -print -quit || true)
			if [[ -n ${found} ]]; then
				recent=yes
			fi
		fi
	done
	if [[ ${recent} != yes ]]; then
		return 0
	fi

	for name in "${state_files[@]}"; do
		path="${folder}/${name}"
		if [[ ! -f ${path} || -L ${path} ]]; then
			continue
		fi
		count=$(awk 'END { print NR }' "${path}") || {
			reasons_failed=yes
			return 0
		}
		total=$((total + count))
		if ((count > line_limit)); then
			over="${over:+${over}, }${name} (${count} lines)"
		fi
	done
	if [[ -n ${over} ]]; then
		printf -v text 'state file over %s lines: %s' "${line_limit}" "${over}"
		reasons_text="${reasons_text}${text}"$'\n'
	fi

	# The newest lines-after record is the one whose name sorts last; the glob is sorted in the C locale.
	if [[ -d ${archive} && ! -L ${archive} ]]; then
		for path in "${archive}"/*--lines-after; do
			if [[ -f ${path} && ! -L ${path} ]]; then
				newest=${path}
			fi
		done
	fi
	if [[ -n ${newest} ]]; then
		read -r value <"${newest}" || true
		value=${value//[[:space:]]/}
		if [[ ${value} =~ ^[0-9]{1,15}$ ]]; then
			baseline=$((10#${value}))
			have_record=yes
		fi
	fi
	delta=$((total - baseline))
	if ((delta >= growth_lines)); then
		if [[ ${have_record} == yes ]]; then
			printf -v text '%s state lines exceed the %s recorded at the last compaction by %s (limit %s)' \
				"${total}" "${baseline}" "${delta}" "${growth_lines}"
		else
			printf -v text '%s state lines with no compaction on record (limit %s)' "${total}" "${growth_lines}"
		fi
		reasons_text="${reasons_text}${text}"$'\n'
	fi
}

# throttle_allows FOLDER: sets throttle_verdict to yes when FOLDER was not reported within the throttle window, and
# records this report. The marker directory must be a real directory this user owns, so a planted link is never
# followed. When the directory or a marker cannot be written the verdict is no, so a per-tool hook stays quiet instead
# of repeating itself.
throttle_allows() {
	local folder=$1 dir key marker tmp now last=0
	throttle_verdict=no
	dir="${TMPDIR:-/tmp}/task-state-due-$(id -u)"
	if [[ ! -d ${dir} ]]; then
		mkdir -m 700 -- "${dir}" 2>/dev/null || return 0
	fi
	if [[ -L ${dir} || ! -d ${dir} || ! -O ${dir} ]]; then
		return 0
	fi
	key=$(printf '%s' "${folder}" | cksum | awk '{ print $1 }')
	marker="${dir}/${key}"
	now=$(date +%s)
	if [[ -f ${marker} && ! -L ${marker} ]]; then
		read -r last <"${marker}" || true
		last=$(whole_number "${last}" 0)
	fi
	if ((last <= now && now - last < throttle_seconds)); then
		return 0
	fi
	# The new marker is written beside the old one and renamed over it, so a link at the old path is replaced, not followed.
	tmp=$(mktemp "${dir}/.report.XXXXXX") || return 0
	if printf '%s\n' "${now}" >"${tmp}" && mv -f -- "${tmp}" "${marker}"; then
		throttle_verdict=yes
		return 0
	fi
	rm -f -- "${tmp}"
	return 0
}

main() {
	local event="" throttled=no folder slug reasons line joined="" report="" script_dir repo local_tmp
	local event_json text_json
	while [[ $# -gt 0 ]]; do
		if [[ $1 == --throttled ]]; then
			throttled=yes
			shift
		elif [[ $1 == --event && $# -ge 2 ]]; then
			event=$2
			shift 2
		else
			shift
		fi
	done
	if [[ -n ${event} && ! ${event} =~ ^[A-Za-z]+$ ]]; then
		return 0
	fi

	script_dir=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
	repo=$(dirname -- "${script_dir}")
	local_tmp="${repo}/local-tmp"
	if [[ ! -d ${local_tmp} || -L ${local_tmp} ]]; then
		return 0
	fi
	for folder in "${local_tmp}"/*/; do
		folder=${folder%/}
		if [[ ! -d ${folder} || -L ${folder} ]]; then
			continue
		fi
		slug=${folder##*/}
		# A control character would break the JSON report, so such a folder is skipped with a note, not reported.
		if [[ ${slug} == *[[:cntrl:]]* ]]; then
			printf 'task-state-due: skipped a folder whose name has a control character; no report for it\n' >&2
			continue
		fi
		# A name that is not valid UTF-8 would corrupt the JSON report, so it is skipped the same way.
		if ! printf '%s' "${slug}" | iconv -f UTF-8 -t UTF-8 >/dev/null 2>&1; then
			printf 'task-state-due: skipped a folder whose name is not valid UTF-8; no report for it\n' >&2
			continue
		fi
		folder_reasons "${folder}"
		# An unreadable state file costs only its own folder; the others are still checked.
		if [[ ${reasons_failed} == yes ]]; then
			printf 'task-state-due: could not read a state file in local-tmp/%s; that folder is skipped\n' "${slug}" >&2
			continue
		fi
		reasons=${reasons_text%$'\n'}
		if [[ -z ${reasons} ]]; then
			continue
		fi
		if [[ ${throttled} == yes ]]; then
			throttle_allows "${folder}"
			if [[ ${throttle_verdict} != yes ]]; then
				continue
			fi
		fi
		joined=""
		while IFS= read -r line; do
			joined="${joined:+${joined}; }${line}"
		done <<<"${reasons}"
		report="${report}compaction due for local-tmp/${slug}: ${joined}; run task-state-compaction-execution before the next unit of work, if this session writes that folder"$'\n'
	done

	if [[ -z ${report} ]]; then
		return 0
	fi
	if [[ -n ${event} ]]; then
		event_json=$(json_string "${event}")
		text_json=$(json_string "${report%$'\n'}")
		printf '{"hookSpecificOutput":{"hookEventName":%s,"additionalContext":%s}}\n' "${event_json}" "${text_json}"
	else
		printf '%s' "${report}"
	fi
}

# The check always exits 0. errexit is off for this one call, so a failure inside main is caught here: it leaves no
# report and is named once on stderr, where the hook's log keeps it.
set +e
(main "$@")
main_status=$?
if ((main_status != 0)); then
	printf 'task-state-due: the check failed; no report was made\n' >&2
fi
exit 0
