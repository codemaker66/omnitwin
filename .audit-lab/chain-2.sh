#!/usr/bin/env bash
# The API suites beside the change: deposits, signatures, the pain points and the webhook on their own database, the
# proposal permissions on the platform database, the route and suite-list tests, the API typecheck, the API package's
# own lint whole, the API tests that walk the source tree, and eight more planted faults on the server.
set -u
. .audit-lab/lib.sh
DUE=src/__tests__/proposal-archive-due-postgres.test.ts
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
lab_step api-lint-whole - . pnpm --filter @omnitwin/api lint
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_note "each fault must fail the case named for it"
lab_step fault-step-skips-permissions the-second-step-skips-who-may-archive packages/api npx vitest run --reporter=verbose "$DUE" -t "is refused to anyone not allowed"
lab_step fault-step-on-any-move the-step-taken-on-any-move packages/api npx vitest run --reporter=verbose "$DUE" -t "is refused to anyone not allowed"
lab_step fault-typed-note-passes a-typed-note-passes-for-the-record packages/api npx vitest run --reporter=verbose "$DUE" -t "refuses a typed note that reads as the record"
lab_step fault-record-without-version the-record-without-its-version packages/api npx vitest run --reporter=verbose "$DUE" -t "names the version left unsigned when an earlier one was signed"
lab_step fault-name-not-looked-up the-name-not-looked-up packages/api npx vitest run --reporter=verbose "$DUE" -t "names the person who did it"
lab_step fault-signature-without-hold a-signature-kept-without-the-hold packages/api npx vitest run --reporter=verbose "$DUE" -t "a signature given as the second step is taken"
lab_step fault-signature-not-checked a-signature-not-checked-under-the-hold packages/api npx vitest run --reporter=verbose "$DUE" -t "a signature given as the second step is taken"
lab_step fault-signature-on-replaced-version a-signature-on-a-replaced-version packages/api npx vitest run --reporter=verbose "$DUE" -t "a new contract version prepared as the client signs"
