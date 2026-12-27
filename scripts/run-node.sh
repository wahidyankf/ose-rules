#!/usr/bin/env bash
# Runs a Node entry under the Node binary this machine can find, so a hook or a GUI host whose PATH omits Node still
# runs its gate. The candidate list matches scripts/agent-policy-router.sh. A missing Node exits 1. A PreToolUse guard
# passes --harness-hook first, and then a missing Node exits 2, the status a harness reads as a blocking refusal. Other
# hooks keep exit 1, which a harness reads as non-blocking, so a missing Node never stops a prompt or a session.
set -euo pipefail

exit_without_node=1
if [[ ${1:-} == --harness-hook ]]; then
	exit_without_node=2
	shift
fi

node_binary=$(command -v node || true)
candidates=("${HOME}/.local/share/mise/shims/node" "${HOME}/.local/bin/node" /opt/homebrew/bin/node /usr/local/bin/node)
for candidate in "${candidates[@]}"; do
	if [[ -n ${node_binary} ]]; then break; fi
	if [[ -x ${candidate} ]]; then node_binary="${candidate}"; fi
done
if [[ -z ${node_binary} ]]; then
	printf '%s\n' 'Repository policy requires Node on PATH, mise, local bin or Homebrew.' >&2
	exit "${exit_without_node}"
fi
# The entry's own children, such as oxfmt and git, find the same tools this Node finds.
node_directory=$(dirname "${node_binary}")
export PATH="${node_directory}:${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:${PATH:-/usr/bin:/bin}"
exec "${node_binary}" "$@"
