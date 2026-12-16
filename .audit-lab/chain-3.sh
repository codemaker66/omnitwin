#!/usr/bin/env bash
# The API and the shared types: the staff-words suite and the event-day suites on the migrated database, the helper
# that holds phrases together, the routes, the types' suite, both typechecks, each package's own lint whole, and the
# API tests that walk the source tree. Clean: every step exits 0.
set -u
. .audit-lab/lib.sh
WORDS=src/__tests__/event-day-staff-words-postgres.test.ts
HELD=src/__tests__/event-day-staff-words.test.ts
lab_note "the change: every step exits 0"
lab_step staff-words-on-the-database - packages/api npx vitest run --reporter=verbose "$WORDS"
lab_step phrases-held-together - packages/api npx vitest run --reporter=verbose "$HELD"
lab_step event-day-routes - packages/api npx vitest run src/__tests__/event-day-ops.test.ts src/__tests__/event-authority-routes.test.ts src/__tests__/required-postgres-suites-check.test.ts
lab_step event-day-on-the-database - packages/api npx vitest run src/__tests__/event-day-task-replay-postgres.test.ts src/__tests__/event-day-awaiting-acknowledgement-postgres.test.ts src/__tests__/untitled-event-reads-postgres.test.ts src/__tests__/ops-handoff-recompile-postgres.test.ts src/__tests__/ops-phase-postgres.test.ts
lab_step erasure-on-the-database - packages/api npx vitest run src/__tests__/people-erasure-postgres.test.ts
lab_step types-suite - packages/types npx vitest run
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step types-lint-as-ci - . pnpm --filter @omnitwin/types lint
lab_step api-lint-as-ci - . pnpm --filter @omnitwin/api lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "API tests that walk the source: $(echo $API_WALKERS | wc -w) files"
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
