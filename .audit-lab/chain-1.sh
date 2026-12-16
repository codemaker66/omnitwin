#!/usr/bin/env bash
# Three changes to the planner joined: a shared layout read only when it holds something new, a piece's own identity,
# and unsaved work never let go of by itself. The typecheck, the lint, the live room's, the editor store's and the
# planner chrome's suites, then eighteen hundred generated sessions of two people. Every step exits 0.
set -u
. .audit-lab/lib.sh
L=src/lib/layout-live/__tests__
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
lab_step live-room-suites - packages/web npx vitest run $L/live-client.test.ts $L/live-document.test.ts $L/piece-identity.test.ts $L/changed-over-colleague.test.ts src/stores/__tests__/editor-store-live.test.ts
lab_step editor-store-suites - packages/web npx vitest run src/stores/__tests__/editor-store src/__tests__/editor-store.test.ts
lab_step planner-chrome-suites - packages/web npx vitest run src/components/planner-chrome src/components/editor/__tests__
lab_step sessions-on-the-three-together - packages/web env LAB_VARIANT=three-together LAB_SESSIONS=900 timeout 2000 npx vitest run $L/piece-identity-sessions.test.ts
