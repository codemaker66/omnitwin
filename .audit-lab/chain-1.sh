#!/usr/bin/env bash
# The live client that reads a layout only when something in it is new, joined with the planner's identities: lint and
# typechecks; every request counted; the identities' named cases whole; the live room's and the store's suites; on
# PostgreSQL the allowances and the batch saves. All pass. Then the live client's two identity rules taken out alone.
set -u
. .audit-lab/lib.sh
S=src
NAMED=$S/lib/layout-live/__tests__/piece-identity.test.ts
OWN_WORK=$S/lib/layout-live/__tests__/put-back-with-own-work.test.ts
MARKED="a table someone put back after it was taken away"
rule_out() { lab_step "$1" "$2" packages/web npx vitest run --reporter=verbose "$NAMED" -t "$MARKED"; }
mkdir -p "$LAB_OUT/notes"
lab_note "every step down to batch-saves-on-postgres exits 0"
lab_step web-lint - . pnpm --filter @omnitwin/web lint
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step requests-counted - packages/web npx vitest run --reporter=verbose $S/lib/layout-live/__tests__/live-client-requests.test.ts
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step own-work-cases - packages/web npx vitest run --reporter=verbose "$OWN_WORK"
lab_step live-room-suites - packages/web npx vitest run --reporter=verbose $S/lib/layout-live/__tests__/live-document.test.ts $S/lib/layout-live/__tests__/live-client.test.ts $S/lib/layout-live/__tests__/changed-over-colleague.test.ts
lab_step store-suites - packages/web npx vitest run --reporter=verbose $S/stores/__tests__/editor-store
lab_step allowances-on-postgres - packages/api npx vitest run --reporter=verbose src/__tests__/layout-traffic-limits-postgres.test.ts
lab_step batch-saves-on-postgres - packages/api npx vitest run --reporter=verbose src/__tests__/placed-object-batch-postgres.test.ts
lab_note "each rule taken out alone: one case fails in each"
rule_out live-removal-drawn a-live-removal-drawn-over-a-worked-on-put-back
rule_out removal-not-told a-removal-of-the-selected-table-not-told
