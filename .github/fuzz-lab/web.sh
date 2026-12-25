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
if [ "$1" = bench ]; then
  (cd packages/web && timeout 560 node ../../.github/fuzz-lab/bench.mjs ../../.github/fuzz-lab/bench.entry.ts ../../out/bench.json) 2>&1 | tee out/bench.txt; echo "measured: exit ${PIPESTATUS[0]}"
  nproc; bash .github/fuzz-lab/seal.sh bench out; exit 0
fi
if [ "$1" = again ]; then
  board() { (cd packages/web && timeout "$1" xvfb-run --auto-servernum pnpm exec playwright test e2e/day-board.spec.ts --project=chromium --reporter=list -g "translated" "${@:2}"); }
  unit() { (cd packages/web && pnpm exec vitest run src/lib/__tests__/translated-page.test.tsx --reporter=verbose); }
  # The new case, over and over while every core has something else to do.
  for _ in $(seq "$(nproc)"); do (while :; do :; done) & done
  board 420 --repeat-each=25 --retries=0 > out/again.txt 2>&1; echo "25 times on a busy runner: exit $?"
  kill $(jobs -p) 2>/dev/null
  grep -hE "^ +[0-9]+ (passed|failed|flaky|skipped)" out/again.txt; grep -oE "\([0-9.]+m?s\)" out/again.txt | sort -V | tail -3 | tr '\n' ' '; echo
  unit > out/unit-now.txt 2>&1; echo "unit, as it is now: exit $?"
  # The guard before this one leaves words behind where React moves a text.
  cp .github/fuzz-lab/translated-page.v2.ts packages/web/src/lib/translated-page.ts
  unit > out/unit-before.txt 2>&1; echo "unit, with the guard before this one: exit $?"
  grep -hE "Tests |^ +[0-9]+ (passed|failed)" out/unit-*.txt
  bash .github/fuzz-lab/seal.sh again out; exit 0
fi
if [ "$1" = twins ]; then
  cp .github/fuzz-lab/twins.fuzz.ts .github/fuzz-lab/reported.fuzz.ts packages/web/e2e/fuzz/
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
if [ "$1" = twins ] && [ "$2" = "twins floor" ]; then
  (cd packages/web && timeout 120 xvfb-run --auto-servernum pnpm exec playwright test -c playwright.fuzz.config.ts -g "reported") > out/reported.txt 2>&1; echo "what the app reports is listed apart: exit $?"
  # The control: the visitor's steps on the captures page, with neither twin translated.
  mkdir -p out/control
  (cd packages/web && rm -f test-results/fuzz-monkey/twins-visitor-1.json && TWIN_CONTROL=1 TWIN_PAGE=/captures FUZZ_SEED=1 timeout 240 xvfb-run --auto-servernum pnpm exec playwright test -c playwright.fuzz.config.ts -g "twins visitor") > out/control/twins-visitor.txt 2>&1; echo "captures, neither translated: exit $?"
  grep -aE "steps compared" out/control/twins-visitor.txt; cp packages/web/test-results/fuzz-monkey/twins-visitor-1.json out/control/ 2>/dev/null
fi
bash .github/fuzz-lab/seal.sh monkey out
