#!/usr/bin/env bash
# The last round before the pull request: scripts/check.sh; the tests that were mended, with the mistakes that got past them; two browser cases alone.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; bad=0; mkdir -p "$OUT"
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
case $PART in
check)
  CHECK_SECONDS=1260 bash scripts/check.sh > "$OUT/check.log" 2>&1; e=$?; echo "LAB check.sh ended with $e after ${SECONDS}s"; [ $e = 0 ] || { bad=1; tail -60 "$OUT/check.log" | sed 's/^/LAB   /'; }
  plain "$OUT/check.log" | grep -aE '^(-- |Note|check\.sh| *Tests | *Test Files |  - )' | cut -c1-220 | sed 's/^/LAB /' ;;
proof)
  cd "$WEB"; MENDED="src/components/shared/__tests__/PageOpening.test.tsx src/api/__tests__/answers-ahead.test.ts src/components/auth/__tests__/GuardedPagePreload.test.tsx"
  JOINED="src/pages/__tests__/RoomsHomePage.test.tsx src/pages/fresh src/__tests__/front-door-routes.test.tsx src/__tests__/app-frame.test.tsx src/lib/__tests__/new-page.test.tsx src/lib/__tests__/planner-intent.test.tsx"
  pnpm exec vitest run $MENDED $JOINED > "$OUT/tests.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  echo "LAB tests: exit $e after ${SECONDS}s"; plain "$OUT/tests.log" | grep -aE '^ *(FAIL|×|Tests |Test Files |AssertionError|TypeError|Error:)|Unhandled' | sort -u | head -30 | sed 's/^/LAB   /'
  python3 "$LAB/plants.py" "$OUT" dead-line-tried-once refusal-read-as-an-answer stranger-sent-to-clerk || bad=1
  # The three again while the machine has twice as much to do as it can: a test that looks too early shows itself here.
  for n in $(seq 8); do (while :; do :; done) & done; red=0
  for n in $(seq 10); do pnpm exec vitest run $MENDED > "$OUT/busy-$n.log" 2>&1 || { red=$((red + 1)); plain "$OUT/busy-$n.log" | grep -aE '^ *(FAIL|×|AssertionError|Error:)' | sort -u | head -6 | sed 's/^/LAB   /'; }; done
  kill $(jobs -p) 2>/dev/null; [ $red = 0 ] || bad=1; echo "LAB busy machine: $((10 - red)) of 10 green after ${SECONDS}s" ;;
browser-two)
  # Red in the big round, where two browsers shared the machine. CI gives each case the machine to itself.
  cd "$WEB"
  E2E_PORT=4321 E2E_WARM_UP=1 timeout 1200 pnpm exec playwright test button-action-audit public-acquisition-visual-performance -g "planner cockpit controls update visible state|landing page renders updated venue photos" \
    --repeat-each 6 --workers 1 --retries 0 --reporter list > "$OUT/two.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  echo "LAB two cases, six times each, one browser at a time: exit $e after ${SECONDS}s"; plain "$OUT/two.log" | grep -aE '^ *(✓|✘|ok|x|[0-9]+ (passed|failed|flaky))|Error:|Expected|Received' | cut -c1-200 | sed 's/^/LAB   /' | tail -40 ;;
esac
exit $bad
