#!/usr/bin/env bash
# The proposal suites written for the route database (port 55476) on a second disposable server, the shared types'
# tests, typecheck and own lint whole, the web typecheck and the web package's own lint whole, and the repository's
# tooling tests.
set -u
. .audit-lab/lib.sh
export VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test
lab_step route-database - . bash .audit-lab/route-db.sh
lab_note "the change: every step exits 0"
lab_step proposal-suites-on-the-route-database - packages/api npx vitest run --reporter=verbose src/__tests__/proposals-desk-postgres.test.ts src/__tests__/proposal-send-records-postgres.test.ts src/__tests__/proposal-client-page-postgres.test.ts src/__tests__/proposals-client-response-postgres.test.ts src/__tests__/deal-stage-from-proposal-postgres.test.ts
lab_step types-tests-whole - packages/types npx vitest run
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-lint-whole - . pnpm --filter @omnitwin/types lint
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
