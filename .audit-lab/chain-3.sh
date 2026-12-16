#!/usr/bin/env bash
# The nightly note removal on PostgreSQL, whose suite holds cases of this change and of the default branch side by
# side, the retention suites beside it, eslint on the API files the change touches; then the whole web suite, first half.
set -u
. .audit-lab/lib.sh
lab_step note-removal-postgres - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts
RET=$(git ls-files 'packages/api/src/__tests__/*retention*.test.ts' | grep -v 'dietary-retention-postgres' | sed 's|^packages/api/||' | tr '\n' ' ')
if [ -n "$RET" ]; then lab_step retention-suites-beside-it - packages/api npx vitest run $RET; else lab_note "no other retention suite"; fi
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/__tests__/dietary-retention-postgres.test.ts src/__tests__/action-log-postgres.test.ts src/__tests__/action-log-routes.test.ts src/routes/action-log.ts src/scripts/run-platform-postgres-tests.ts
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
