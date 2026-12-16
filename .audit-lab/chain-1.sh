#!/usr/bin/env bash
# Two changes to the planner's live client joined: reads asked only when the server holds something new, and a piece's
# own identity. The typecheck, the web package's own lint, the live room's and the editor store's suites, and the
# generated sessions of two people while answers are lost. Every step exits 0.
set -u
. .audit-lab/lib.sh
L=src/lib/layout-live/__tests__
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
lab_step live-room-suites - packages/web npx vitest run src/lib/layout-live src/stores/__tests__/editor-store-live.test.ts
lab_step editor-store-suites - packages/web npx vitest run src/stores/__tests__/editor-store src/__tests__/editor-store.test.ts
lab_step sessions-on-the-two-together - packages/web env LAB_VARIANT=both-together LAB_SESSIONS=300 timeout 1500 npx vitest run $L/piece-identity-sessions.test.ts
