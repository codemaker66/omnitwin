#!/usr/bin/env bash
# A table moved just before another layout is opened: the repository's own case and a wider one, on the change and with
# the old question put back (was the layout a public preview), which each must catch; the wider one on the code before
# this change too, where the save itself sent the move. Then the suites beside it, and the change as code.
set -u
. .audit-lab/lib.sh
OLD=ec5614608e5e99ece8aacd47d55ee7a91a506412
SRC="packages/web/src/lib/editor-history.ts packages/web/src/lib/action-log.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx"
OWN=src/stores/__tests__/editor-store-last-step-before-another-layout.test.ts
LEAVING=src/stores/__tests__/zz-lab-last-step-before-another-layout.test.ts
put() { lab_probe last-step-before-another-layout.test.ts "packages/web/$LEAVING"; }
lab_step own-case - packages/web npx vitest run "$OWN"
lab_step own-case-with-the-old-question another-layout-asks-the-old-question packages/web npx vitest run "$OWN"
put
lab_step wider-case - packages/web npx vitest run "$LEAVING"
put
lab_step wider-case-with-the-old-question another-layout-asks-the-old-question packages/web npx vitest run "$LEAVING"
put
lab_step wider-case-with-everyone-sent another-layout-sends-whoever-it-is packages/web npx vitest run "$LEAVING"
lab_old "$OLD" $SRC
put
lab_step wider-case-before-the-change - packages/web npx vitest run "$LEAVING"
lab_note "the suites beside it, and the change as code: each must pass"
lab_step own-suites - packages/web npx vitest run \
  src/stores/__tests__/editor-store-history-steps.test.ts src/stores/__tests__/editor-store-history-replay.test.ts \
  src/stores/__tests__/editor-store-action-log.test.ts src/stores/__tests__/editor-store-leaving.test.ts \
  src/stores/__tests__/editor-store-preview-routes.test.ts src/stores/__tests__/editor-store-guest-notes.test.ts \
  src/stores/__tests__/editor-store-recorder-reset.test.ts src/stores/__tests__/editor-store-request-ownership.test.ts \
  src/stores/__tests__/editor-store-live.test.ts src/stores/__tests__/editor-store-conflict-choice.test.ts \
  src/lib/layout-live/__tests__/live-client.test.ts src/components/editor/__tests__/editor-bridge-leave.test.tsx
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step eslint-changed - . npx eslint packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx packages/web/src/lib/editor-history.ts packages/web/src/lib/action-log.ts packages/web/src/stores/__tests__/editor-store-history-steps.test.ts packages/web/src/stores/__tests__/editor-store-history-replay.test.ts packages/web/src/stores/__tests__/editor-store-last-step-before-another-layout.test.ts
