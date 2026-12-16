#!/usr/bin/env bash
# The suites and checks beside the change: the validator's tests, the shared types' typecheck and whole
# lint, the API typecheck and the API's whole lint, the freeze route, evidence and timeline tests that need
# no database, the API tests that walk the source, the platform PostgreSQL gate, and the room timeline's status
# suite on a second disposable server.
set -u
. .audit-lab/lib.sh
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "the change: every step exits 0 (API tests that walk the source: $(echo $API_WALKERS | wc -w) files)"
lab_step types-validator-tests - packages/types npx vitest run --reporter=verbose src/__tests__/layout-validator.test.ts src/__tests__/canonical-layout-snapshot.test.ts
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-lint-whole - . pnpm --filter @omnitwin/types lint
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-lint-whole - . pnpm --filter @omnitwin/api lint
lab_step freeze-evidence-timeline-units - packages/api npx vitest run --reporter=verbose src/__tests__/phase-layout-snapshot-routes.test.ts src/__tests__/saved-layout-evidence.test.ts src/__tests__/room-layout-timeline-routes.test.ts src/__tests__/event-architect-routes.test.ts src/__tests__/required-postgres-suites-check.test.ts
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step platform-postgres-gate - . pnpm --filter @omnitwin/api test:platform-db
export VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test
lab_step route-database - . bash .audit-lab/route-db.sh
lab_step room-timeline-status-suite - packages/api npx vitest run --reporter=verbose src/__tests__/room-layout-timeline-status-postgres.test.ts
