#!/usr/bin/env bash
# The branch merged with the default branch, API side: the repository's tooling tests, the route's PostgreSQL suite,
# the typecheck, and eslint on the changed file. Every step must exit 0.
set -u
. .audit-lab/lib.sh
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step postgres-phase-moves - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts
lab_step events-route - packages/api npx vitest run src/__tests__/events.test.ts
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-events-route - packages/api node ./node_modules/eslint/bin/eslint.js src/routes/events.ts
