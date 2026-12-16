#!/usr/bin/env bash
# The suites beside the change: deposits, signatures, the pain points and the webhook on their own database, the
# proposal permissions (archive and delete of accepted proposals) on the platform database, the route and suite-list
# tests, the API typecheck, eslint on the changed API files, and the API tests that walk the source tree.
set -u
. .audit-lab/lib.sh
export VENVIEWER_PAYMENTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_payments_test
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_step payments-database - . bash .audit-lab/payments-db.sh
lab_note "the change: every step exits 0 (API tests that walk the source: $(echo $API_WALKERS | wc -w) files)"
lab_step deposits-suite - packages/api npx vitest run --reporter=verbose src/__tests__/deposits-postgres.test.ts
lab_step contract-signatures-suite - packages/api npx vitest run --reporter=verbose src/__tests__/contract-signatures-postgres.test.ts
lab_step pain-points-and-webhook - packages/api npx vitest run --reporter=verbose src/__tests__/one-event-pain-points-postgres.test.ts src/__tests__/stripe-webhook-postgres.test.ts src/__tests__/stripe-test-mode-lock.test.ts src/__tests__/deposit-events.test.ts
lab_step proposal-permissions - packages/api npx vitest run --reporter=verbose src/__tests__/proposal-permissions-postgres.test.ts
lab_step proposal-routes-and-suite-list - packages/api npx vitest run --reporter=verbose src/__tests__/proposals-routes.test.ts src/__tests__/required-postgres-suites-check.test.ts
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/services/accepted-due.ts src/routes/proposals.ts src/__tests__/proposal-archive-due-postgres.test.ts src/scripts/check-required-postgres-suites.ts
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
