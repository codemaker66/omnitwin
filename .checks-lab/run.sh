#!/usr/bin/env bash
# A first look at a change to the web app: types, lint of the changed files, and the tests beside them.
set -uo pipefail
PART=$1; OUT=$PWD/lab-out; LAB=$PWD/.checks-lab; mkdir -p "$OUT"; bad=0
cd packages/web
clean() { sed 's/\x1b\[[0-9;]*m//g' "$1"; }
if [ "$PART" = types ]; then
  pnpm exec eslint $(sed -n 's#^packages/web/##p' "$LAB/files.txt") > "$OUT/lint.log" 2>&1 & lint=$!
  pnpm typecheck > "$OUT/types.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
  echo "LAB types $code after ${SECONDS}s"; clean "$OUT/types.log" | grep -E "error TS" | sort -u | head -60 | sed 's/^/LAB   /'
  wait $lint; code=$?; [ $code = 0 ] || bad=1
  echo "LAB lint $code after ${SECONDS}s"; [ $code = 0 ] || clean "$OUT/lint.log" | head -80 | sed 's/^/LAB   /'
  exit $bad
fi
pnpm exec vitest run $(grep . "$LAB/$PART.txt") > "$OUT/$PART.log" 2>&1; code=$?
echo "LAB $PART $code after ${SECONDS}s"
clean "$OUT/$PART.log" | grep -E '^ *(FAIL|×|Tests |Test Files |AssertionError|TypeError|ReferenceError|Error:)|Unhandled|^ +❯ src/' | awk '!seen[$0]++' | head -120 | sed 's/^/LAB   /'
exit $code
