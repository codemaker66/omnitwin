#!/usr/bin/env bash
# web.sh text | web.sh monkey "<group>" <seed>: the web fuzzers, with everything they say sealed.
set -uo pipefail
mkdir -p out
if [ "$1" = text ]; then
  (cd packages/web && FUZZ_SEED=1 pnpm exec vitest run --config vitest.fuzz.config.ts --reporter=verbose) > out/text.txt 2>&1; echo "text: exit $?"
  (cd packages/web && pnpm exec vitest run src/lib/__tests__/translated-page.test.tsx src/__tests__/error-boundary.test.tsx --reporter=verbose) > out/unit.txt 2>&1; echo "web unit: exit $?"
  grep -hE "Tests |Test Files " out/text.txt out/unit.txt
  (cd packages/web && pnpm exec tsc --noEmit && pnpm exec tsc -p e2e --noEmit) > out/types.txt 2>&1; echo "web types: exit $?"
  (cd packages/web && node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js src/test src/lib src/main.tsx e2e/fuzz) > out/lint.txt 2>&1; echo "web lint: exit $?"
  bash .github/fuzz-lab/seal.sh text out; exit 0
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
