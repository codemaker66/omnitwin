#!/usr/bin/env bash
# The frame that waited for nothing: which tests a slow machine turns red, before and after the mend; then the house's own check.
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
BASE=$(tr -d '[:space:]' < "$LAB/base.txt")
git merge-base --is-ancestor "$BASE" HEAD || { echo "LAB wrong base: $BASE is not behind this tree"; exit 1; }
git update-ref refs/remotes/origin/master "$BASE"
since() { echo "$(( $(date +%s) - STARTED )) s"; }
cd "$WEB"
FRAME=src/components/shared/PageOpening.tsx; OWN=src/components/shared/__tests__/PageOpening.test.tsx; APP=src/__tests__/app-frame.test.tsx
ROUTES="src/__tests__/front-door-routes.test.tsx src/__tests__/splat-access.test.tsx src/components/auth/__tests__/EventArchitectRoutes.test.tsx src/components/auth/__tests__/GuardedPagePreload.test.tsx src/components/auth/__tests__/SetupSheetRoute.test.tsx"
mkdir -p "$OUT/new"; cp $FRAME "$OUT/new/frame.tsx"; cp $APP "$OUT/new/app.tsx"
old() { git show "$BASE:packages/web/$1" > "$1"; }
new() { cp "$OUT/new/frame.tsx" $FRAME; cp "$OUT/new/app.tsx" $APP; }
slow() { sed -i 's/= \[2_000, 12_000, 24_000\] as const/= [20, 120, 240] as const/' $FRAME; grep -q '\[20, 120, 240\]' $FRAME || { echo "LAB the short times did not go in"; exit 1; }; }
bad=0
# run <name> <green|red> <files...>
run() {
  local name=$1 want=$2 code got; shift 2
  pnpm exec vitest run "$@" > "$OUT/$name.log" 2>&1; code=$?; got=$([ $code = 0 ] && echo green || echo red)
  sed -i 's/\x1b\[[0-9;]*m//g' "$OUT/$name.log"
  [ "$got" = "$want" ] || bad=1
  echo "LAB $name: $got, $([ "$got" = "$want" ] && echo "as expected" || echo "NOT AS EXPECTED") after $(since);$(grep -E '^ *Tests ' "$OUT/$name.log" | tr -s ' ')"
  grep -E '^ *FAIL ' "$OUT/$name.log" | sort -u | cut -c1-220 | sed 's/^/LAB   /'
  [ $code = 0 ] || echo "LAB   of them for a request of the frame's own: $(grep -cE 'at Timeout\.tryTheLine' "$OUT/$name.log")"
}
run 1-mended-as-it-stands green $ROUTES $APP $OWN
old $FRAME; old $APP; slow; run 2-old-frame-on-a-slow-machine red $ROUTES $APP
new; old $APP; slow;        run 3-new-frame-old-app-test-slow red $ROUTES $APP
new; slow;                  run 4-mended-on-a-slow-machine green $ROUTES $APP
old $FRAME;                 run 5-the-new-case-without-the-mend red $OWN
# A machine that is really slow: three times as many busy loops as it has processors, with the true times.
busy() { for _ in $(seq $(( $(nproc) * 3 ))); do ( while :; do :; done ) & done; }
idle() { kill $(jobs -p) 2>/dev/null; wait 2>/dev/null; }
new; old $FRAME; old $APP; busy; for n in 1 2 3 4; do pnpm exec vitest run src/__tests__/front-door-routes.test.tsx > "$OUT/6-old-busy-$n.log" 2>&1; echo "LAB 6 old frame, busy machine, round $n: exit $?; $(sed 's/\x1b\[[0-9;]*m//g' "$OUT/6-old-busy-$n.log" | grep -E 'send /landing|^ *Tests ' | tr -s ' ' | tr '\n' ';' | cut -c1-200)"; done; idle
new; busy; for n in 1 2 3 4; do pnpm exec vitest run src/__tests__/front-door-routes.test.tsx $APP > "$OUT/7-new-busy-$n.log" 2>&1; code=$?; [ $code = 0 ] || bad=1; echo "LAB 7 mended, busy machine, round $n: exit $code; $(sed 's/\x1b\[[0-9;]*m//g' "$OUT/7-new-busy-$n.log" | grep -E '✓|×|^ *Tests |^ *FAIL' | tr -s ' ' | tr '\n' ';' | cut -c1-400)"; done; idle
new; git diff --stat | sed 's/^/LAB changed after the rounds: /'
cd "$ROOT"
CHECK_SECONDS=$(( 22 * 60 - ($(date +%s) - STARTED) )) bash scripts/check.sh > "$OUT/check.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
echo "LAB check.sh $code after $(since)"; sed 's/\x1b\[[0-9;]*m//g' "$OUT/check.log" | grep -E '^(-- |Note|check\.sh| *Tests |  - )' | sed 's/^/LAB   /'
[ $code = 0 ] || tail -60 "$OUT/check.log" | sed 's/^/LAB   /'
echo "LAB done, bad=$bad after $(since)"; exit $bad
