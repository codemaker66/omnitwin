#!/usr/bin/env bash
# The API side of the pushed commit: the route's PostgreSQL suite, the typecheck, and eslint on the changed file.
set -u
. .audit-lab/lib.sh
lab_step postgres-phase-moves - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-events-route - packages/api node ./node_modules/eslint/bin/eslint.js src/routes/events.ts
