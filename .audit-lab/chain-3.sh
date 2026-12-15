#!/usr/bin/env bash
# The phase route on PostgreSQL, the room-delete writers, the shared contract, the whole API suite and the tooling
# tests on the branch as it goes out. Every step must exit 0.
set -u
. .audit-lab/lib.sh
lab_step postgres-phase-moves - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts
lab_step types-tests - packages/types npx vitest run
lab_step platform-gate - . pnpm --filter @omnitwin/api test:platform-db
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
