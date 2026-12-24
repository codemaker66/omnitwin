#!/usr/bin/env bash
# T-1060: types, lint and the touched page tests; and the slot in a real browser, with pictures.
set -uo pipefail
cd packages/web
case "$1" in
check)
  rm -f e2e/zz-slot-pictures.spec.ts
  pnpm run typecheck > ../../lab-out/types.log 2>&1; t=$?
  node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js $(git diff --name-only --diff-filter=AM --relative origin/master -- 'src/*.ts' 'src/*.tsx' 'e2e/*.ts' | grep -v zz-slot) > ../../lab-out/lint.log 2>&1; l=$?
  node node_modules/vitest/vitest.mjs run src/lib/__tests__/unsent-words.test.ts src/components/conversations src/components/dashboard src/components/requests src/components/events src/components/auth src/pages/__tests__/ClientHomePage.test.tsx src/pages/hallkeeper > ../../lab-out/tests.log 2>&1; v=$?
  tail -n 15 ../../lab-out/types.log ../../lab-out/lint.log ../../lab-out/tests.log | sed 's/^/LAB /'; grep -E "FAIL|AssertionError" ../../lab-out/tests.log | sort -u | head -20 | sed 's/^/LAB /'
  echo "LAB types $t lint $l tests $v"; exit $((t + l + v)) ;;
before)
  # The new cases on the code as it was: each must be red, and for its own reason.
  OLD=$(git diff --name-only --relative origin/master -- src ':!*__tests__*'); git checkout -q origin/master -- $OLD; echo "$OLD" | sed 's/^/LAB as it was: /'
  node node_modules/vitest/vitest.mjs run src/components/conversations/__tests__/SlotConversation.test.tsx src/components/dashboard/__tests__/DashboardLayout.test.tsx src/lib/__tests__/unsent-words.test.ts src/pages/__tests__/ClientHomePage.test.tsx > ../../lab-out/before.log 2>&1; v=$?
  sed -E 's/\x1b\[[0-9;]*[mAK]//g' ../../lab-out/before.log | grep -E "^ FAIL|Error: |Test Files|Tests " | head -60 | sed 's/^/LAB /'; echo "LAB tests on the old code: $v (must not be 0)"; [ $v -ne 0 ] ;;
browser)
  pnpm exec playwright test --update-snapshots=none --retries=0 --reporter=list e2e/zz-slot-pictures.spec.ts e2e/living-timetable-slot.spec.ts > ../../lab-out/browser.log 2>&1; b=$?
  sed -E 's/\x1b\[[0-9;]*[mAK]//g' ../../lab-out/browser.log | grep -E "LAB|✘|✓|passed|failed|Error:" | head -60 | sed 's/^/LAB /'; exit $b ;;
esac
