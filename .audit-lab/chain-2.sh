#!/usr/bin/env bash
# The planted fault the last commits' unit case holds (must fail); then the web package whole: its typecheck,
# its own lint, the web tests that walk the source tree, the tooling tests and the browser inventory's own
# tests (every one of those steps exits 0).
set -u
. .audit-lab/lib.sh
D=src/components/editor/__tests__/PlannerCommandDeck.test.tsx

lab_note "the planted fault: must fail"
lab_step deck-words-fault deck-always-says-kept-on-device packages/web npx vitest run $D -t "words for the drawing"

lab_note "the web package whole: every step exits 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step browser-inventory-tests - . node --test .github/gpu/*.test.mjs
