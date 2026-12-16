#!/usr/bin/env bash
# The checks beside the change: the API typecheck and whole lint, the shared types' typecheck and whole lint, the
# freeze route, evidence and suite-list tests that need no database, and the API tests that walk the source. No
# suite is added, so the platform gate's list is unchanged.
set -u
. .audit-lab/lib.sh
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "the change: every step exits 0 (API tests that walk the source: $(echo $API_WALKERS | wc -w) files)"
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-lint-whole - . pnpm --filter @omnitwin/api lint
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-lint-whole - . pnpm --filter @omnitwin/types lint
lab_step freeze-evidence-units - packages/api npx vitest run --reporter=verbose src/__tests__/phase-layout-snapshot-routes.test.ts src/__tests__/saved-layout-evidence.test.ts src/__tests__/required-postgres-suites-check.test.ts
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
