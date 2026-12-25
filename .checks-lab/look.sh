#!/usr/bin/env bash
# The whole product on this runner (the repository's own starter), then every page this branch changes, looked at.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
setsid bash .claude/skills/verify/whole-app.sh --hold > "$LAB_OUT/whole-app.log" 2>&1 &
UP=$!
for _ in $(seq 1 240); do curl --silent --fail --max-time 2 http://127.0.0.1:5183/ > /dev/null && break; kill -0 $UP 2>/dev/null || break; sleep 2; done
curl --silent --fail --max-time 2 http://127.0.0.1:5183/ > /dev/null || { echo "the app did not start"; tail -n 60 "$LAB_OUT/whole-app.log"; exit 8; }
timeout --kill-after=10 540 node .checks-lab/look.mjs; RAN=$?
kill -TERM -- "-$UP" 2> /dev/null; sleep 4
exit $RAN
