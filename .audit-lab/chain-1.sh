#!/usr/bin/env bash
# The planner's piece identities after two lines were written as the linter asks: the typecheck, the web package's own
# lint as CI runs it, the named cases and the suites of the files changed, the generated sessions, and two faults
# planted beside the changed lines, which must each fail.
set -u
. .audit-lab/lib.sh
L=src/lib/layout-live/__tests__
NAMED=$L/piece-identity.test.ts
OVER=$L/changed-over-colleague.test.ts
LEAVING=src/stores/__tests__/editor-store-leaving.test.ts
SESSIONS=$L/piece-identity-sessions.test.ts
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
lab_step named-cases-and-rules - packages/web npx vitest run $NAMED $OVER $L/live-document.test.ts $L/live-client.test.ts src/lib/__tests__/unheard-save.test.ts
lab_step editor-store-and-beside - packages/web npx vitest run src/stores/__tests__/editor-store src/__tests__/editor-store.test.ts src/components/planner-chrome/__tests__/slate-refused-clear.test.tsx src/components/editor/__tests__/editor-bridge-autosave.test.ts src/components/editor/__tests__/editor-bridge-leave.test.tsx
lab_step sessions-on-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=300 timeout 1200 npx vitest run "$SESSIONS"
lab_note "faults planted beside the two changed lines: each must fail"
lab_step identities-not-on-the-device identities-not-kept-on-the-device packages/web npx vitest run $NAMED $LEAVING
lab_step over-a-colleague-rule-out over-a-colleague-rule-taken-out packages/web npx vitest run $OVER $L/live-document.test.ts
