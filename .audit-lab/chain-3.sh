#!/usr/bin/env bash
# Both steps together: the batch suite on PostgreSQL, the PostgreSQL gate, the editor store's, bridge's and live
# room's suites, then the second half of the whole web suite.
set -u
. .audit-lab/lib.sh
lab_step batch-suite-on-postgresql - packages/api npx vitest run --reporter=verbose src/__tests__/placed-object-batch-postgres.test.ts
lab_step postgresql-gate - . pnpm --filter @omnitwin/api test:platform-db
lab_step editor-store-suites - packages/web npx vitest run src/stores/__tests__/editor-store src/__tests__/editor-store.test.ts
lab_step bridge-and-note-suites - packages/web npx vitest run src/components/editor/__tests__/editor-bridge-autosave.test.ts src/components/editor/__tests__/editor-bridge-leave.test.tsx src/components/editor/__tests__/restored-work-autosave.test.tsx src/components/editor/__tests__/ObjectNotePanel.test.tsx src/lib/__tests__/anonymous-planner-draft.test.ts
lab_step live-room-suites - packages/web npx vitest run src/lib/layout-live/__tests__/live-client.test.ts src/lib/layout-live/__tests__/live-document.test.ts src/stores/__tests__/editor-store-live.test.ts
lab_note "the API's whole suite runs with the API's own step, on a database no other suite has used"
lab_note "the whole web suite, second half"
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
