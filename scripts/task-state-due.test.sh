#!/usr/bin/env bash
# Behaviour of the task-state due check: which state folders under local-tmp are due, what a report says, how the
# throttle holds, and that the check never writes in local-tmp, follows no link, prints no file contents, and always
# exits 0. The hook bindings that run it are checked against their settings files too. Each case runs in a fixture
# checkout it creates and removes, so the real checkout and its local-tmp are never written.
set -euo pipefail
unset TASK_STATE_LINE_LIMIT TASK_STATE_GROWTH_LINES TASK_STATE_WINDOW_MINUTES TASK_STATE_THROTTLE_SECONDS
uid=$(id -u)

repo=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/task-state-due-test.XXXXXX")
work=$(CDPATH='' cd -- "${work}" && pwd -P)
trap 'rm -rf -- "$work"' EXIT HUP INT TERM
failures=0
fail() {
	printf 'FAIL: %s\n' "$1" >&2
	failures=$((failures + 1))
}

script="${repo}/scripts/task-state-due.sh"
if [[ ! -f ${script} ]]; then
	fail 'scripts/task-state-due.sh is missing'
	exit 1
fi
if ! command -v jq >/dev/null 2>&1; then
	fail 'jq is required'
	exit 1
fi

checkout="${work}/checkout"
export TMPDIR="${work}/tmp"
mkdir -p "${checkout}/scripts"
cp "${script}" "${checkout}/scripts/"
status=0

# fresh: an empty local-tmp and an empty marker directory for the next case.
fresh() {
	rm -rf -- "${checkout}/local-tmp" "${TMPDIR}"
	mkdir -p -- "${checkout}/local-tmp" "${TMPDIR}"
}
# put FOLDER FILE COUNT: writes COUNT numbered lines to local-tmp/FOLDER/FILE with a fresh modification time.
put() {
	local path="${checkout}/local-tmp/$1/$2"
	mkdir -p -- "$(dirname -- "${path}")"
	awk -v count="$3" 'BEGIN { for (i = 1; i <= count; i++) print "line " i }' >"${path}"
}
# record FOLDER STAMP VALUE: writes the lines-after record archive/STAMP--lines-after holding VALUE.
record() {
	local path="${checkout}/local-tmp/$1/archive/$2--lines-after"
	mkdir -p -- "$(dirname -- "${path}")"
	printf '%s\n' "$3" >"${path}"
}
# age FOLDER: moves every file in the folder to 2020, outside the window.
age() {
	find "${checkout}/local-tmp/$1" -type f -exec touch -t 202001010000 {} +
}
# snapshot: names and checksums of the whole fixture checkout, to show what a run wrote.
snapshot() {
	(cd -- "${checkout}" && find . | sort && find . -type f -exec cksum {} + | sort)
}
# run_due [ARGS...]: runs the check from outside the checkout and keeps its status and streams.
run_due() {
	status=0
	(cd -- "${work}" && bash "${checkout}/scripts/task-state-due.sh" "$@") >"${work}/out" 2>"${work}/err" || status=$?
}
# expect_silent NAME [ARGS...]: exit 0, no report, nothing on stderr.
expect_silent() {
	local name=$1
	shift
	run_due "$@"
	[[ ${status} == 0 ]] || fail "${name}: exit ${status}, want 0"
	[[ ! -s "${work}/out" ]] || fail "${name}: printed a report, want none"
	[[ ! -s "${work}/err" ]] || fail "${name}: wrote to stderr"
}
# expect_due NAME SLUG REASON [ARGS...]: exit 0, one report line naming local-tmp/SLUG with the reason and the instruction.
expect_due() {
	local name=$1 slug=$2 reason=$3
	shift 3
	run_due "$@"
	[[ ${status} == 0 ]] || fail "${name}: exit ${status}, want 0"
	lines=$(wc -l <"${work}/out")
	[[ ${lines} -eq 1 ]] || fail "${name}: want one report line"
	grep -Fq -- "local-tmp/${slug}:" "${work}/out" || fail "${name}: report does not name local-tmp/${slug}"
	grep -Fq -- '; ;' "${work}/out" && fail "${name}: report has an empty reason"
	grep -Fq -- "${reason}" "${work}/out" || fail "${name}: report lacks '${reason}'"
	grep -Fq -- "run task-state-compaction-execution before the next unit of work, if this session writes that folder" \
		"${work}/out" || fail "${name}: report lacks the instruction"
}

# Case: no local-tmp at all.
fresh
rm -rf -- "${checkout}/local-tmp"
expect_silent 'no local-tmp'

# Case: a folder without a handoff or progress file is not a state folder, however large its state files are.
fresh
put loose TODO.md 1500
expect_silent 'no handoff or progress file'

# Case: a total of exactly 1000 lines is not over the limit; one more line is.
fresh
put exact HANDOFF.md 3
put exact TODO.md 1000
record exact 20260101T0000Z 1003
expect_silent 'a file of exactly 1000 lines'
fresh
put big HANDOFF.md 3
put big TODO.md 1001
record big 20260101T0000Z 1004
expect_due 'a file over 1000 lines' big 'state file over 1000 lines: TODO.md (1001 lines)'

# Case: lower-case progress.md and upper-case PROGRESS.md each qualify the folder.
fresh
put lower progress.md 2
put lower TODO.md 1001
record lower 20260101T0000Z 1003
expect_due 'progress.md qualifies a folder' lower 'TODO.md (1001 lines)'
fresh
put upper PROGRESS.md 2
put upper TODO.md 1001
record upper 20260101T0000Z 1003
expect_due 'PROGRESS.md qualifies a folder' upper 'TODO.md (1001 lines)'

# Case: a folder whose state files are all outside the window is not due.
fresh
put stale HANDOFF.md 3
put stale TODO.md 1001
record stale 20260101T0000Z 1004
age stale
expect_silent 'every state file outside the window'

# Case: one recent state file keeps the folder in scope.
fresh
put mixed HANDOFF.md 3
put mixed TODO.md 1001
record mixed 20260101T0000Z 1004
touch -t 202001010000 "${checkout}/local-tmp/mixed/TODO.md"
expect_due 'one recent state file keeps the folder' mixed 'TODO.md (1001 lines)'

# Case: a file that is not a state file is never counted.
fresh
put notes HANDOFF.md 3
put notes notes.md 5000
expect_silent 'a non-state file is not counted'

# Case: growth with no record: exactly 200 state lines is due, 199 is not.
fresh
put g200 HANDOFF.md 100
put g200 TODO.md 100
expect_due 'a total of exactly 200 with no record' g200 '200 state lines with no compaction on record (limit 200)'
fresh
put g199 HANDOFF.md 100
put g199 TODO.md 99
expect_silent 'a total of 199 with no record'

# Case: growth is measured from the newest lines-after record, not an older one; other archive names are ignored.
fresh
put grow HANDOFF.md 50
put grow TODO.md 1000
record grow 20251201T0000Z 100
record grow 20260101T0000Z 500
record grow 20260301T0000Z 900
printf '%s\n' 5 >"${checkout}/local-tmp/grow/archive/20270101T0000Z--ledger.tsv"
expect_silent 'the newest record is the baseline'

# Case: growth of exactly 200 over the newest record is due; 199 is not.
fresh
put nd HANDOFF.md 100
put nd PROGRESS.md 1000
record nd 20260301T0000Z 900
expect_due 'growth of exactly 200 over the newest record' nd '1100 state lines exceed the 900 recorded at the last compaction by 200 (limit 200)'
fresh
put nd2 HANDOFF.md 99
put nd2 PROGRESS.md 1000
record nd2 20260301T0000Z 900
expect_silent 'growth of 199 over the newest record'

# Case: a record that is not a whole number counts as no record.
fresh
put bad HANDOFF.md 100
put bad TODO.md 100
record bad 20260301T0000Z many
expect_due 'a record that is not a number' bad '200 state lines with no compaction on record (limit 200)'

# Case: the limits come from the environment; a value that is not a whole number falls back to the default.
fresh
put envl HANDOFF.md 3
put envl TODO.md 6
record envl 20260101T0000Z 9
export TASK_STATE_LINE_LIMIT=5
expect_due 'the line limit from the environment' envl 'state file over 5 lines: TODO.md (6 lines)'
unset TASK_STATE_LINE_LIMIT
fresh
put envg HANDOFF.md 5
put envg TODO.md 5
export TASK_STATE_GROWTH_LINES=10
expect_due 'the growth limit from the environment' envg '10 state lines with no compaction on record (limit 10)'
unset TASK_STATE_GROWTH_LINES
fresh
put badenv HANDOFF.md 3
put badenv TODO.md 1001
record badenv 20260101T0000Z 1004
export TASK_STATE_LINE_LIMIT=abc
expect_due 'a limit that is not a whole number falls back to 1000' badenv 'state file over 1000 lines'
unset TASK_STATE_LINE_LIMIT

# Case: a linked state file is neither counted nor read, and a linked folder is not a folder.
fresh
put lnk HANDOFF.md 3
awk 'BEGIN { for (i = 1; i <= 5000; i++) print "outside " i }' >"${work}/outside.md"
ln -s "${work}/outside.md" "${checkout}/local-tmp/lnk/TODO.md"
expect_silent 'a linked state file'
fresh
put real HANDOFF.md 3
put real TODO.md 1001
record real 20260101T0000Z 1004
ln -s real "${checkout}/local-tmp/linked"
expect_due 'a linked folder is not reported' real 'TODO.md (1001 lines)'

# Case: a report never carries file contents.
fresh
put secret HANDOFF.md 3
{
	printf 'CONTENT-MARKER-7f3a\n'
	awk 'BEGIN { for (i = 2; i <= 1001; i++) print "line " i }'
} >"${checkout}/local-tmp/secret/TODO.md"
record secret 20260101T0000Z 1004
expect_due 'a report without contents' secret 'TODO.md (1001 lines)'
if grep -Fq -- 'CONTENT-MARKER-7f3a' "${work}/out" "${work}/err"; then
	fail 'a report printed file contents'
fi

# Case: a plain run writes nothing into the checkout.
fresh
put w HANDOFF.md 3
put w TODO.md 1001
record w 20260101T0000Z 1004
before=$(snapshot)
run_due
after=$(snapshot)
[[ ${after} == "${before}" ]] || fail 'a plain run wrote into the checkout'

# Case: JSON for a hook event carries the report as additionalContext, with quotes and backslashes escaped.
fresh
slug='q"uote\slash'
put "${slug}" HANDOFF.md 3
put "${slug}" TODO.md 1001
record "${slug}" 20260101T0000Z 1004
run_due --event PostToolUse
[[ ${status} == 0 ]] || fail 'JSON report: exit is not 0'
jq -e --arg s "local-tmp/${slug}" \
	'.hookSpecificOutput.hookEventName == "PostToolUse" and (.hookSpecificOutput.additionalContext | contains($s))' \
	"${work}/out" >/dev/null 2>&1 || fail 'JSON report is not a PostToolUse additionalContext naming the folder'
fresh
expect_silent 'JSON for a folder that is not due' --event PostToolUse

# Case: an event name that is not a plain word prints nothing.
fresh
put bn HANDOFF.md 3
put bn TODO.md 1001
record bn 20260101T0000Z 1004
expect_silent 'an event name with punctuation' --event 'Bad"Name'

# Case: throttled mode reports a folder once per window, keeps the marker outside the checkout, and reports again
# once the window is zero.
fresh
put t1 HANDOFF.md 3
put t1 TODO.md 1001
record t1 20260101T0000Z 1004
before=$(snapshot)
expect_due 'the first throttled report' t1 'TODO.md (1001 lines)' --throttled
expect_silent 'the same folder inside the window' --throttled
after=$(snapshot)
[[ ${after} == "${before}" ]] || fail 'throttled runs wrote into the checkout'
listing=$(ls -A "${TMPDIR}/task-state-due-${uid}" 2>/dev/null || true)
[[ -n ${listing} ]] || fail 'the marker is not under TMPDIR'
export TASK_STATE_THROTTLE_SECONDS=0
expect_due 'a zero window reports again' t1 'TODO.md (1001 lines)' --throttled
unset TASK_STATE_THROTTLE_SECONDS

# Case: two due folders are each reported once.
fresh
put ta HANDOFF.md 3
put ta TODO.md 1001
record ta 20260101T0000Z 1004
put tb HANDOFF.md 3
put tb TODO.md 1001
record tb 20260101T0000Z 1004
run_due --throttled
lines=$(wc -l <"${work}/out")
[[ ${status} == 0 && ${lines} -eq 2 ]] || fail 'two due folders: want one line each'
expect_silent 'two due folders inside the window' --throttled

# Case: a planted link where the marker directory belongs is never followed, and nothing is reported.
fresh
put tl HANDOFF.md 3
put tl TODO.md 1001
record tl 20260101T0000Z 1004
rm -rf -- "${TMPDIR}"
mkdir -p -- "${TMPDIR}" "${work}/victim"
ln -s "${work}/victim" "${TMPDIR}/task-state-due-${uid}"
run_due --throttled
[[ ${status} == 0 ]] || fail 'a planted marker directory: exit is not 0'
[[ ! -s "${work}/out" ]] || fail 'a planted marker directory: reported anyway'
listing=$(ls -A "${work}/victim" 2>/dev/null || true)
[[ -z ${listing} ]] || fail 'a planted marker directory was written through'

# Case: a planted link where a marker file belongs is replaced, not followed.
fresh
put tf HANDOFF.md 3
put tf TODO.md 1001
record tf 20260101T0000Z 1004
run_due --throttled
marker=$(find "${TMPDIR}/task-state-due-${uid}" -type f -print -quit || true)
printf 'keep\n' >"${work}/victim-file"
rm -f -- "${marker}"
ln -s "${work}/victim-file" "${marker}"
export TASK_STATE_THROTTLE_SECONDS=0
expect_due 'a planted marker file' tf 'TODO.md (1001 lines)' --throttled
unset TASK_STATE_THROTTLE_SECONDS
content=$(cat "${work}/victim-file")
[[ ${content} == keep ]] || fail 'a planted marker file was written through'

# Case: one unreadable state file suppresses only its own folder. The stub awk fails for the file under bb and passes
# every other read to the real awk.
fresh
put aa HANDOFF.md 3
put aa TODO.md 1001
record aa 20260101T0000Z 1004
put bb HANDOFF.md 3
put bb TODO.md 1001
record bb 20260101T0000Z 1004
mkdir -p -- "${work}/stub"
real_awk=$(command -v awk)
printf '#!/usr/bin/env bash\ncase "$*" in *"/bb/"*) exit 1 ;; esac\nexec "%s" "$@"\n' "${real_awk}" >"${work}/stub/awk"
chmod 755 "${work}/stub/awk"
status=0
(cd -- "${work}" && PATH="${work}/stub:${PATH}" bash "${checkout}/scripts/task-state-due.sh") >"${work}/out" 2>"${work}/err" || status=$?
[[ ${status} == 0 ]] || fail "an unreadable file: exit ${status}, want 0"
lines=$(wc -l <"${work}/out")
[[ ${lines} -eq 1 ]] || fail 'an unreadable file: want the other folder reported, one line'
grep -Fq -- 'local-tmp/aa:' "${work}/out" || fail 'an unreadable file: the readable folder is not reported'
grep -Fq -- 'could not read a state file in local-tmp/bb' "${work}/err" || fail 'an unreadable file: no note names the folder'
rm -rf -- "${work}/stub"

# Case: a folder whose name holds a control character is skipped with a note, so the JSON stays valid and the other
# folder is still reported.
fresh
ctrl="ctl$(printf '\001')name"
put "${ctrl}" HANDOFF.md 3
put "${ctrl}" TODO.md 1001
record "${ctrl}" 20260101T0000Z 1004
put okctl HANDOFF.md 3
put okctl TODO.md 1001
record okctl 20260101T0000Z 1004
run_due --event PostToolUse
[[ ${status} == 0 ]] || fail 'a control character in a folder name: exit is not 0'
jq -e --arg s 'local-tmp/okctl:' '.hookSpecificOutput.additionalContext | contains($s)' "${work}/out" >/dev/null 2>&1 ||
	fail 'a control character in a folder name: the JSON report is not valid or lacks the other folder'
grep -Fq -- 'has a control character' "${work}/err" || fail 'a control character in a folder name: no note on stderr'

# Case: a failing read leaves no report, names its folder on stderr, and still exits 0. A stub awk that always fails
# makes every line count fail.
fresh
put broken HANDOFF.md 3
put broken TODO.md 1001
record broken 20260101T0000Z 1004
mkdir -p -- "${work}/stub"
printf '#!/usr/bin/env bash\nexit 1\n' >"${work}/stub/awk"
chmod 755 "${work}/stub/awk"
status=0
(cd -- "${work}" && PATH="${work}/stub:${PATH}" bash "${checkout}/scripts/task-state-due.sh") >"${work}/out" 2>"${work}/err" || status=$?
[[ ${status} == 0 ]] || fail "a failing check: exit ${status}, want 0"
[[ ! -s "${work}/out" ]] || fail 'a failing check printed a report'
grep -Fq -- 'could not read a state file in local-tmp/broken' "${work}/err" || fail 'a failing read named no folder on stderr'
rm -rf -- "${work}/stub"

# Case: a lines-after record with a leading zero is read as decimal, not as octal.
fresh
put lz HANDOFF.md 100
put lz TODO.md 1000
record lz 20260301T0000Z 0900
expect_due 'a record with a leading zero' lz '1100 state lines exceed the 900 recorded at the last compaction by 200 (limit 200)'

# Case: an environment limit with a leading zero is read as decimal.
fresh
put lzl HANDOFF.md 3
put lzl TODO.md 6
record lzl 20260101T0000Z 9
export TASK_STATE_LINE_LIMIT=0005
expect_due 'a limit with a leading zero' lzl 'state file over 5 lines: TODO.md (6 lines)'
unset TASK_STATE_LINE_LIMIT

# Case: a throttle marker with a leading zero is read as decimal, so a report inside the window stays quiet.
fresh
put lzt HANDOFF.md 3
put lzt TODO.md 1001
record lzt 20260101T0000Z 1004
expect_due 'the first throttled report before a marker is rewritten' lzt 'TODO.md (1001 lines)' --throttled
now=$(date +%s)
for marker in "${TMPDIR}/task-state-due-${uid}"/*; do
	printf '0%s\n' "${now}" >"${marker}"
done
expect_silent 'a marker with a leading zero inside the window' --throttled

# Case: a folder name that is not valid UTF-8 is skipped with a note, so the report stays valid and the other folder
# is reported.
fresh
bad=$(printf 'bad\377name')
put "${bad}" HANDOFF.md 3
put "${bad}" TODO.md 1001
record "${bad}" 20260101T0000Z 1004
put okutf HANDOFF.md 3
put okutf TODO.md 1001
record okutf 20260101T0000Z 1004
run_due --event PostToolUse
[[ ${status} == 0 ]] || fail 'an invalid UTF-8 name: exit is not 0'
high=$(printf '\377')
if LC_ALL=C grep -q -- "${high}" "${work}/out"; then
	fail 'an invalid UTF-8 name reached the report'
fi
jq -e --arg s 'local-tmp/okutf:' '.hookSpecificOutput.additionalContext | contains($s)' "${work}/out" >/dev/null 2>&1 ||
	fail 'an invalid UTF-8 name: the other folder is not in a valid report'
grep -Fq -- 'is not valid UTF-8' "${work}/err" || fail 'an invalid UTF-8 name: no note on stderr'

# Case: a folder name in valid UTF-8 is still reported.
fresh
cafe=$(printf 'caf\303\251')
put "${cafe}" HANDOFF.md 3
put "${cafe}" TODO.md 1001
record "${cafe}" 20260101T0000Z 1004
expect_due 'a valid UTF-8 name' "${cafe}" 'TODO.md (1001 lines)'

# Wiring: each harness binding runs the check on the events it supports, and the Claude PreToolUse guard is unchanged.
check_wiring() {
	local settings=$1 event=$2 suffix=$3
	jq -e --arg e "${event}" --arg s "${suffix}" \
		'[.hooks[$e][]?.hooks[]?.command // empty] | any(endswith($s))' "${repo}/${settings}" >/dev/null 2>&1 ||
		fail "${settings}: ${event} does not run the task-state check"
}
for settings in .claude/settings.json .codex/hooks.json; do
	check_wiring "${settings}" SessionStart 'scripts/task-state-due.sh" --event SessionStart'
	check_wiring "${settings}" UserPromptSubmit 'scripts/task-state-due.sh" --event UserPromptSubmit'
	check_wiring "${settings}" PostToolUse 'scripts/task-state-due.sh" --throttled --event PostToolUse'
done
jq -e '.hooks.PreToolUse == [{"hooks":[{"type":"command","command":"bash \"$CLAUDE_PROJECT_DIR/scripts/agent-policy-hook.sh\"","timeout":30}]}]' \
	"${repo}/.claude/settings.json" >/dev/null 2>&1 || fail 'the Claude PreToolUse guard changed'

if ((failures > 0)); then
	printf '%s check(s) failed\n' "${failures}" >&2
	exit 1
fi
printf 'task-state-due tests passed\n'
