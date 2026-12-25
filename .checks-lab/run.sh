#!/usr/bin/env bash
# T-1092 on the whole product: the web app, the real API and a throwaway PostgreSQL, started by the repository's own verify skill.
set -uo pipefail
ROOT=$PWD; OUT=$ROOT/lab-out; STARTED=$(date +%s); bad=0; export LOOKS=$OUT/looks; mkdir -p "$LOOKS"
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
cp .checks-lab/look-1092.journey.ts packages/web/e2e/journeys/
timeout 1100 bash .claude/skills/verify/whole-app.sh look-1092 > "$OUT/whole.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
echo "LAB whole product: exit $code after $(minutes) min"; plain "$OUT/whole.log" | grep -aE '^ *([0-9]+ (passed|failed|flaky|skipped))|^ +[0-9]+\) |^ *(Error|Expected|Received)|LOOK |^    > ' | awk '!seen[$0]++' | cut -c1-420 | sed 's/^/LAB   /'
[ $code = 0 ] || plain "$OUT/whole.log" | tail -40 | cut -c1-300 | sed 's/^/LAB   | /'
echo "LAB done after $(minutes) min"; exit $bad
