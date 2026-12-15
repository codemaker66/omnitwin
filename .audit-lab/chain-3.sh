#!/usr/bin/env bash
# The API side: the layout's own allowances and the closed HEAD through the whole app on the migrated database,
# the limiter's and the batch route's suites, three planted faults, the API typecheck and eslint on the changed
# API files.
set -u
. .audit-lab/lib.sh
LIMITS=src/__tests__/layout-traffic-limits-postgres.test.ts
lab_note "the change: every step exits 0"
lab_step layout-allowances - packages/api npx vitest run --reporter=verbose "$LIMITS"
lab_step limiter-and-batch-route - packages/api npx vitest run --reporter=verbose src/__tests__/rate-limit-identity.test.ts src/__tests__/placed-objects.test.ts src/__tests__/configurations.test.ts
lab_step batch-route-on-the-database - packages/api npx vitest run --reporter=verbose src/__tests__/signed-in-guest-notes-postgres.test.ts src/__tests__/guest-save-limits-postgres.test.ts
lab_note "each fault must fail the case named for it"
lab_step fault-saves-on-shared-allowance saves-back-on-the-shared-allowance packages/api npx vitest run --reporter=verbose "$LIMITS" -t "spent the hundred"
lab_step fault-reads-on-shared-allowance reads-back-on-the-shared-allowance packages/api npx vitest run --reporter=verbose "$LIMITS" -t "spent the hundred"
lab_step fault-head-beside-the-read a-head-beside-the-layout-read packages/api npx vitest run --reporter=verbose "$LIMITS" -t "HEAD of a layout"
lab_note "the change: every step exits 0"
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/routes/placed-objects.ts src/routes/configurations.ts "$LIMITS"
