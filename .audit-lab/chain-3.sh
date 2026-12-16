#!/usr/bin/env bash
# The checks around the change: the API's typecheck, eslint on the changed files, the API tests that walk the source,
# the target guards and the list of required suites, the tooling tests, the health and error units, the readiness
# suite on its own database.
# Clean: every step exits 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "every step exits 0 (API tests that walk the source: $(echo $API_WALKERS | wc -w) files)"
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/db/connection-wait.ts src/db/client.ts src/index.ts src/lib/errors.ts src/middleware/error-normalizer.ts src/middleware/require-editable-config.ts src/scripts/check-required-postgres-suites.ts "$PG_SUITE" "$NEON_SUITE" "$MODEL" "$ROUTE" "$UNIT" src/__tests__/helpers/connection-wait-cases.ts src/__tests__/helpers/connection-wait-model.ts
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step postgres-target-guards-and-suite-list - packages/api npx vitest run --reporter=verbose src/__tests__/postgres-test-target-guards.test.ts src/__tests__/required-postgres-suites-check.test.ts
lab_step tooling-tests - . bash -c 'node --test .github/scripts/*.test.mjs'
lab_step health-and-error-units - packages/api npx vitest run --reporter=verbose src/__tests__/health.test.ts src/__tests__/rate-limit-identity.test.ts src/__tests__/routes-inventory.test.ts src/__tests__/middleware/error-normalizer.test.ts src/__tests__/middleware/require-editable-config.test.ts src/__tests__/migration-readiness.test.ts
lab_step readiness-database - . bash .audit-lab/readiness-db.sh
lab_step readiness-suite - packages/api env VENVIEWER_READINESS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_readiness_test npx vitest run --reporter=verbose src/__tests__/health-readiness-postgres.test.ts
lab_step api-lint-as-ci - . pnpm --filter @omnitwin/api lint
