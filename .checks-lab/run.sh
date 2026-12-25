#!/usr/bin/env bash
# The last look at a reading that comes to an end and at the tiny question that mends the line (T-1075), on the master it lands on.
#   final         its tests with the mistakes they have to catch, the tests that read the whole tree, lint and types
#   browser-dead  every page of the built site on a line that dies as it opens: does it open by itself, and when
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; bad=0; mkdir -p "$OUT"
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
cd "$WEB"
case $PART in
final)
  ( pnpm run typecheck > "$OUT/types.log" 2>&1; echo $? > "$OUT/types.exit" ) & types=$!
  pnpm exec vitest run src/api/__tests__/reading-limit.test.ts src/api/__tests__/answers-ahead.test.ts src/__tests__/api-client.test.ts $(cat "$LAB/readers.txt") > "$OUT/own.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  echo "LAB own tests and those that read the whole tree: exit $e after ${SECONDS}s"; plain "$OUT/own.log" | grep -aE '^ *(FAIL|×|Tests |Test Files |AssertionError|TypeError|Error:)|Unhandled' | sort -u | head -40 | sed 's/^/LAB   /'
  pnpm exec eslint src/api src/__tests__/api-client.test.ts > "$OUT/lint.log" 2>&1; e=$?; [ $e = 0 ] || bad=1; echo "LAB lint: $e after ${SECONDS}s"; [ $e = 0 ] || tail -30 "$OUT/lint.log" | sed 's/^/LAB   /'
  wait $types; e=$(cat "$OUT/types.exit"); [ "$e" = 0 ] || bad=1; echo "LAB types: $e after ${SECONDS}s"; [ "$e" = 0 ] || grep -a "error TS" "$OUT/types.log" | head -30 | sed 's/^/LAB   /'
  python3 "$LAB/plants.py" "$OUT" || bad=1 ;;
browser-dead)
  VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48445 pnpm exec vite build --outDir "$ROOT/lab-dist/now" --emptyOutDir > "$OUT/build.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  echo "LAB build: $e, $(ls "$ROOT/lab-dist/now/assets" 2>/dev/null | wc -l) files after ${SECONDS}s"
  timeout 900 node "$LAB/dead.mjs" now "$ROOT/lab-dist/now" "$OUT/dead" 45 no > "$OUT/dead.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  echo "LAB dead: exit $e after ${SECONDS}s"; sed 's/^/LAB /' "$OUT/dead.log" | cut -c1-1500; rm -rf "$ROOT/lab-dist" ;;
esac
exit $bad
