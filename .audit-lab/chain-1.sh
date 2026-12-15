#!/usr/bin/env bash
# The tree as it goes out: the suites the change touches, the typecheck, eslint on its files and the tooling tests.
# Every step here must exit 0.
set -u
. .audit-lab/lib.sh
lab_step retention-suite - packages/api npx vitest run --reporter=verbose src/__tests__/dietary-retention-postgres.test.ts
lab_step suites-beside-it - packages/api npx vitest run --reporter=verbose src/__tests__/dietary-retention-errors.test.ts src/__tests__/admin-dietary-retention.test.ts src/__tests__/run-cleanup.test.ts
lab_step signed-in-guest-notes - packages/api npx vitest run src/__tests__/signed-in-guest-notes-postgres.test.ts
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed-files - packages/api node ./node_modules/eslint/bin/eslint.js src/services/dietary-retention.ts src/services/piece-note-retention.ts src/services/people-retention.ts src/scripts/run-cleanup.ts src/routes/admin.ts src/__tests__/dietary-retention-postgres.test.ts src/__tests__/dietary-retention-errors.test.ts src/__tests__/admin-dietary-retention.test.ts src/__tests__/run-cleanup.test.ts src/__tests__/signed-in-guest-notes-postgres.test.ts
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
