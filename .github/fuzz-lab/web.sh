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
  for file in packages/web/src/lib/guest-list/export.ts packages/web/src/pages/diary/lib/board-time.ts; do git show "HEAD~4:$file" > "$file.was" && [ -s "$file.was" ] || { echo "no older $file"; exit 1; }; mv "$file.was" "$file"; echo "as it was: $file"; done
  echo 'export function keepGoingWhenTranslated(): void { return; }' > packages/web/src/lib/translated-page.ts
  (cd packages/web && pnpm exec vitest run src/lib/guest-list/__tests__/export.test.ts src/pages/diary/lib/__tests__/board-time.test.ts src/lib/__tests__/translated-page.test.tsx --reporter=verbose) > out/unit-without.txt 2>&1; echo "web unit without the fixes: exit $?"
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
if [ "$1" = again ]; then
  timeout 200 pnpm --filter @omnitwin/api fuzz --seed 9 --seconds 60 > out/api.txt 2>&1; echo "API fuzzer for a minute: exit $?"
  grep -hE "requests to|finds?\.|No new crash|Known and" out/api.txt | sed -E 's# All of it:.*##'; cp -r packages/api/.test-results/fuzz-api out/api-results 2>/dev/null
  # The new case, over and over while every core has something else to do.
  for _ in $(seq "$(nproc)"); do (while :; do :; done) & done
  (cd packages/web && timeout 560 xvfb-run --auto-servernum pnpm exec playwright test e2e/day-board.spec.ts --project=chromium --reporter=list -g "translated" --repeat-each=25 --retries=0) > out/again.txt 2>&1; echo "25 times on a busy runner: exit $?"
  grep -hE "^ +[0-9]+ (passed|failed|flaky|skipped)" out/again.txt; grep -oE "\([0-9.]+m?s\)" out/again.txt | sort -V | tail -3 | tr '\n' ' '
  kill $(jobs -p) 2>/dev/null; bash .github/fuzz-lab/seal.sh again out; exit 0
fi
if [ "$1" = twins ]; then
  cp .github/fuzz-lab/twins.fuzz.ts packages/web/e2e/fuzz/twins.fuzz.ts
  [ "${GUARD:-}" = tracks ] && cp .github/fuzz-lab/translated-page.v2.ts packages/web/src/lib/translated-page.ts
fi
[ -z "${FUZZ_WEATHER:-}" ] && unset FUZZ_WEATHER
if [ "${GUARD:-}" = "off" ]; then sed -i '/^keepGoingWhenTranslated();$/d; /translated-page.js/d' packages/web/src/main.tsx; echo "main.tsx without the guard: $(grep -c keepGoingWhenTranslated packages/web/src/main.tsx) mentions"; fi
setsid pnpm --filter @omnitwin/api journeys:stack > out/stack.txt 2>&1 &
for _ in $(seq 1 90); do curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null && break; sleep 1; done
curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null && echo "The stack is ready." || echo "The stack is not ready."
(cd packages/web && FUZZ_SEED=$3 FUZZ_SECONDS=${4:-25} timeout 560 xvfb-run --auto-servernum pnpm exec playwright test -c playwright.fuzz.config.ts -g "$2") > out/monkey.txt 2>&1; echo "monkey: exit $?"
grep -aE "steps on [0-9]+ pages|steps compared" out/monkey.txt
cp -r packages/web/test-results/fuzz-monkey out/finds 2>/dev/null
if [ "${TWIN_CONTROL:-}" = 1 ]; then
  # What the app reports itself and goes on without is listed apart: the seed that met one.
  (cd packages/web && FUZZ_SEED=31 FUZZ_SECONDS=10 timeout 240 xvfb-run --auto-servernum pnpm exec playwright test -c playwright.fuzz.config.ts -g "the front door") > out/front-door.txt 2>&1; echo "front door: exit $?"
  grep -aE "steps on [0-9]+ pages" out/front-door.txt; cp -r packages/web/test-results/fuzz-monkey out/finds 2>/dev/null
fi
bash .github/fuzz-lab/seal.sh monkey out
