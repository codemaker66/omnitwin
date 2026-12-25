#!/usr/bin/env bash
# T-1092: pictures of every state of the hallkeeper's sheet on a phone, a desk and paper, from CI's own built app, then the cases of the page.
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; STARTED=$(date +%s); bad=0
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
cd "$WEB"; export E2E_WEB_SERVER=built E2E_WARM_UP=1; mkdir -p "$OUT/looks"
sed -i "s#D:/claude/whole-project-20261224/sheet/looks#$OUT/looks#" e2e/look-1092.spec.ts
pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$OUT/build.log" 2>&1; echo "LAB built: exit $? after $(minutes) min"
run() { # <name> <port> <playwright arguments>...
  local name=$1 port=$2 code; shift 2
  E2E_PORT=$port timeout 600 xvfb-run --auto-servernum pnpm exec playwright test "$@" --workers 2 --retries 0 --reporter line --update-snapshots=none --output "$OUT/art-$name" > "$OUT/$name.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
  echo "LAB $name: exit $code after $(minutes) min"; plain "$OUT/$name.log" | grep -aE '^ *([0-9]+ (passed|failed|flaky|skipped))|^ +[0-9]+\) |^ *Error:|LOOK ' | awk '!seen[$0]++' | cut -c1-420 | sed 's/^/LAB   /'
}
run look 4321 e2e/look-1092.spec.ts
run cases 4322 e2e/hallkeeper.spec.ts
ls "$OUT/looks" | sed 's/^/LAB picture /'
echo "LAB done after $(minutes) min"; exit $bad
