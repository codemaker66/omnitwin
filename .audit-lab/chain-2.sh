#!/usr/bin/env bash
# The typechecks and each touched package's own lint, whole, as CI runs them; the tests that walk the source tree;
# the repository's tooling tests. Clean: every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step types-lint-as-ci - . pnpm --filter @omnitwin/types lint
lab_step api-lint-as-ci - . pnpm --filter @omnitwin/api lint
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "API tests that walk the source: $(echo $API_WALKERS | wc -w) files"
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
