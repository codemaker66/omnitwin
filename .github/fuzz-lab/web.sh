#!/usr/bin/env bash
# web.sh text | web.sh monkey "<group>" <seed>: the web fuzzers, with everything they say sealed.
set -uo pipefail
mkdir -p out
if [ "$1" = text ]; then
  (cd packages/web && FUZZ_SEED=1 pnpm exec vitest run --config vitest.fuzz.config.ts --reporter=verbose) > out/text.txt 2>&1; echo "text: exit $?"
  units="src/lib/__tests__/translated-page.test.tsx src/lib/guest-list/__tests__/export.test.ts src/lib/guest-list/__tests__/parse-paste.test.ts src/pages/diary/lib/__tests__/board-time.test.ts src/__tests__/error-boundary.test.tsx src/__tests__/house-tokens.test.ts"
  (cd packages/web && pnpm exec vitest run $units --reporter=verbose) > out/unit.txt 2>&1; echo "web unit: exit $?"
  grep -hE "Tests |Test Files " out/text.txt out/unit.txt
  (cd packages/web && pnpm exec tsc --noEmit && pnpm exec tsc -p e2e --noEmit) > out/types.txt 2>&1; echo "web types: exit $?"
  (cd packages/web && node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js src/test src/lib src/main.tsx src/pages/diary/lib e2e/fuzz e2e/day-board.spec.ts) > out/lint.txt 2>&1; echo "web lint: exit $?"
  for file in packages/web/src/lib/guest-list/export.ts packages/web/src/pages/diary/lib/board-time.ts; do git show "HEAD~1:$file" > "$file"; echo "as it was: $file"; done
  (cd packages/web && pnpm exec vitest run src/lib/guest-list/__tests__/export.test.ts src/pages/diary/lib/__tests__/board-time.test.ts --reporter=verbose) > out/unit-without.txt 2>&1; echo "web unit without the fixes: exit $?"
  bash .github/fuzz-lab/seal.sh text out; exit 0
fi
if [ "$1" = browser ]; then
  (cd packages/web && E2E_START_SERVER=false pnpm exec playwright test e2e/day-board.spec.ts --list --project=chromium --update-snapshots=none --reporter=json) > out/inventory.json 2> out/inventory-err.txt; echo "listing: exit $?"
  (cd packages/web && timeout 300 xvfb-run --auto-servernum pnpm exec playwright test e2e/day-board.spec.ts --project=chromium --reporter=list) > out/with.txt 2>&1; echo "Day Board: exit $?"
  sed -i '/^keepGoingWhenTranslated();$/d; /translated-page.js/d' packages/web/src/main.tsx; echo "main.tsx without the guard: $(grep -c keepGoingWhenTranslated packages/web/src/main.tsx) mentions"
  (cd packages/web && timeout 200 xvfb-run --auto-servernum pnpm exec playwright test e2e/day-board.spec.ts --project=chromium --reporter=list -g "translated") > out/without.txt 2>&1; echo "Day Board without the guard: exit $?"
  grep -hE "^ +[0-9]+ (passed|failed|flaky|skipped)" out/with.txt out/without.txt
  bash .github/fuzz-lab/seal.sh browser out; exit 0
fi
[ -z "${FUZZ_WEATHER:-}" ] && unset FUZZ_WEATHER
if [ "${GUARD:-}" = off ]; then sed -i '/^keepGoingWhenTranslated();$/d; /translated-page.js/d' packages/web/src/main.tsx; echo "main.tsx without the guard: $(grep -c keepGoingWhenTranslated packages/web/src/main.tsx) mentions"; fi
setsid pnpm --filter @omnitwin/api journeys:stack > out/stack.txt 2>&1 &
for _ in $(seq 1 90); do curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null && break; sleep 1; done
curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null && echo "The stack is ready." || echo "The stack is not ready."
(cd packages/web && FUZZ_SEED=$3 FUZZ_SECONDS=${4:-25} timeout 560 xvfb-run --auto-servernum pnpm exec playwright test -c playwright.fuzz.config.ts -g "$2") > out/monkey.txt 2>&1; echo "monkey: exit $?"
grep -aE "steps on [0-9]+ pages" out/monkey.txt
cp -r packages/web/test-results/fuzz-monkey out/finds 2>/dev/null
bash .github/fuzz-lab/seal.sh monkey out
