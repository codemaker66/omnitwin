#!/usr/bin/env bash
# What the repository asks for before a pull request, on a machine of its own, and the Day Board in a browser.
set -uo pipefail
OUT=$PWD/lab-out; mkdir -p "$OUT"; bad=0
say() { sed -E 's/\x1b\[[0-9;]*m//g' | cut -c1-240 | sed 's/^/LAB /'; }
step() { # step <name> <folder> <command...>
  local name=$1 dir=$2 from=$SECONDS e; shift 2
  (cd "$dir" && "$@") > "$OUT/$name.log" 2>&1; e=$?
  echo "LAB $name ended with $e after $((SECONDS - from))s"
  grep -aE "^-- |^Note: |^check.sh: |^  - |Tests  |Test Files |^# (tests|pass|fail|skipped)|^not ok|^ +[0-9]+ (passed|failed|flaky|skipped)| FAIL |^ +✘" "$OUT/$name.log" | head -40 | say
  [ $e -eq 0 ] || { bad=1; tail -60 "$OUT/$name.log" | say; }
}
case $1 in
  check)
    step check-sh . env CHECK_SECONDS=1200 bash scripts/check.sh
    step tooling . bash -c 'node --test --test-concurrency=4 .github/scripts/*.test.mjs .github/gpu/*.test.mjs'
    step api-lint . pnpm --filter @omnitwin/api lint
    ;;
  browser-final)
    step day-board-thrice packages/web env CI=1 E2E_WARM_UP=1 pnpm exec playwright test e2e/day-board.spec.ts --project=chromium --update-snapshots=none --repeat-each=3 --retries=0 --reporter=list
    grep -a "saves the day's sheets" "$OUT/day-board-thrice.log" | say
    step check-sh . env CHECK_SECONDS=1200 bash scripts/check.sh
    step api-lint . pnpm --filter @omnitwin/api lint
    step web-lint . pnpm --filter @omnitwin/web lint
    ;;
  browser)
    step web-pages packages/web pnpm exec vitest run src/pages/hallkeeper src/api/__tests__/hallkeeper-day-pdf.test.ts src/components/requests/__tests__/slot-requests-contrast.test.ts src/__tests__/bundle-splitting.test.ts src/__tests__/house-tokens.test.ts src/__tests__/hud-chunk-isolation.test.ts
    step api-guards packages/api pnpm exec vitest run src/__tests__/enquiry-name-writers-guard.test.ts src/__tests__/env-reads.test.ts src/__tests__/events-made-for-guard.test.ts src/__tests__/outer-column-guard.test.ts src/__tests__/postgres-test-target-guards.test.ts src/__tests__/refused-connection-answered-503.test.ts src/__tests__/sheet-pdf-privacy.test.ts src/__tests__/routes-inventory.test.ts src/__tests__/cors-preflight.test.ts src/__tests__/sheet-pdf-seam.test.ts src/__tests__/sheet-pdf-style.test.ts src/__tests__/sheet-pdf-fonts.test.ts
    step day-board-thrice packages/web env CI=1 E2E_WARM_UP=1 pnpm exec playwright test e2e/day-board.spec.ts --project=chromium --update-snapshots=none --repeat-each=3 --retries=0 --reporter=list
    grep -a "saves the day's sheets" "$OUT/day-board-thrice.log" | say
    step neighbours packages/web env CI=1 E2E_WARM_UP=1 pnpm exec playwright test e2e/hallkeeper.spec.ts e2e/staff-shell.spec.ts e2e/keyboard-focus-performance.spec.ts e2e/operational-state-visual-performance.spec.ts e2e/navigation.spec.ts --project=chromium --update-snapshots=none --retries=0 --reporter=list
    ;;
esac
exit $bad
