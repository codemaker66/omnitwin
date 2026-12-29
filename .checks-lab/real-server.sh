#!/usr/bin/env bash
# The whole-app check's made-up venue on its throwaway database, up for as long as real-server.mjs asks its questions.
#   bash .checks-lab/real-server.sh after|before
set -uo pipefail
log="$LAB_OUT/whole-app-$1.log"
# The packages the server reads, built from the files that lie here now (an earlier step may have built others).
pnpm --filter @omnitwin/types build && pnpm --filter @omnitwin/reconstruction-foundry build || exit 1
bash .claude/skills/verify/whole-app.sh --hold > "$log" 2>&1 &
app=$!
for ((n = 0; n < 900; n++)); do
  curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null 2>&1 && break
  kill -0 "$app" 2>/dev/null || { echo "the made-up venue did not start:"; tail -n 60 "$log"; exit 1; }
  sleep 1
done
(cd packages/api && node --import tsx ../../.checks-lab/real-server.mjs "$1")
code=$?
kill -TERM "$app" 2>/dev/null; wait "$app" 2>/dev/null
tail -n 5 "$log"
exit "$code"
