#!/usr/bin/env bash
# A reading that never ends gets an end (T-1075): its tests with the mistakes they have to catch, then every page on a line that died, before and after.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; bad=0; mkdir -p "$OUT"
BEFORE=$(tr -d '[:space:]' < "$LAB/before.txt")
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
case $PART in
tests)
  cd "$WEB"; OWN="src/api/__tests__/reading-limit.test.ts src/api/__tests__/answers-ahead.test.ts src/__tests__/api-client.test.ts"
  pnpm exec vitest run $OWN > "$OUT/own.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  echo "LAB own tests: exit $e after ${SECONDS}s"; plain "$OUT/own.log" | grep -aE '^ *(FAIL|×|Tests |Test Files |AssertionError|TypeError|Error:)|Unhandled' | sort -u | head -40 | sed 's/^/LAB   /'
  python3 "$LAB/plants.py" "$OUT" || bad=1
  # The files as they were before: which of the new cases does each of them fail?
  mkdir -p "$OUT/kept"; cp src/api/client.ts src/api/answers-ahead.ts "$OUT/kept/"
  git show "$BEFORE:packages/web/src/api/client.ts" > src/api/client.ts; git show "$BEFORE:packages/web/src/api/answers-ahead.ts" > src/api/answers-ahead.ts
  pnpm exec vitest run src/api/__tests__/reading-limit.test.ts > "$OUT/without.log" 2>&1; e=$?; [ $e != 0 ] || bad=1
  echo "LAB without the change: exit $e"; plain "$OUT/without.log" | grep -aE '^ *(FAIL|×|Tests |Test Files )' | sort -u | head -30 | sed 's/^/LAB   /'
  cp "$OUT/kept/client.ts" "$OUT/kept/answers-ahead.ts" src/api/; rm -rf "$OUT/kept"; cd "$ROOT"
  pnpm --filter @omnitwin/web exec eslint src/api src/__tests__/api-client.test.ts > "$OUT/lint.log" 2>&1; e=$?; [ $e = 0 ] || bad=1; echo "LAB lint of the folder: $e after ${SECONDS}s"; [ $e = 0 ] || tail -30 "$OUT/lint.log" | sed 's/^/LAB   /'
  pnpm --filter @omnitwin/web typecheck > "$OUT/types.log" 2>&1; e=$?; [ $e = 0 ] || bad=1; echo "LAB types: $e after ${SECONDS}s"; [ $e = 0 ] || grep -a "error TS" "$OUT/types.log" | head -30 | sed 's/^/LAB   /'
  ;;
browser-before|browser-after)
  # 52 seconds: 35 without an answer, and time for a page that then asks a second thing over the line that the browser gives up in the meantime.
  SIDE=${PART#browser-}; DIR=$ROOT; WATCH=52; PRESS=press
  if [ "$SIDE" = before ]; then
    WATCH=60; PRESS=no; git worktree add -q "$ROOT/../before" "$BEFORE"; DIR=$ROOT/../before
    (cd "$DIR" && pnpm install --frozen-lockfile --prefer-offline && pnpm --filter @omnitwin/types build) > "$OUT/install.log" 2>&1
  fi
  (cd "$DIR/packages/web" && VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48445 pnpm exec vite build --outDir "$ROOT/lab-dist/$SIDE" --emptyOutDir) > "$OUT/build.log" 2>&1
  echo "LAB built $SIDE: $(ls "$ROOT/lab-dist/$SIDE/assets" 2>/dev/null | wc -l) files after ${SECONDS}s"
  # The stand itself is this change's in both, so that the two are asked the same.
  cd "$WEB"; timeout 1000 node "$LAB/dead.mjs" "$SIDE" "$ROOT/lab-dist/$SIDE" "$OUT/dead" $WATCH $PRESS > "$OUT/dead.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  echo "LAB dead $SIDE: exit $e after ${SECONDS}s"; sed 's/^/LAB /' "$OUT/dead.log" | cut -c1-1500; rm -rf "$ROOT/lab-dist" ;;
check)
  CHECK_SECONDS=1260 bash scripts/check.sh > "$OUT/check.log" 2>&1; e=$?; echo "LAB check.sh ended with $e after ${SECONDS}s"; [ $e = 0 ] || { bad=1; tail -60 "$OUT/check.log" | sed 's/^/LAB   /'; }
  plain "$OUT/check.log" | grep -aE '^(-- |Note|check\.sh| *Tests | *Test Files |  - )' | cut -c1-220 | sed 's/^/LAB /' ;;
esac
exit $bad
