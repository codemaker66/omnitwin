#!/usr/bin/env bash
# The two earlier probes on the change as it now stands: ten things a planner does beside a colleague, and generated
# sessions whose history is followed piece by piece. Then a table moved just before another layout is opened: on the
# change and on the code before it.
set -u
. .audit-lab/lib.sh
OLD=ec5614608e5e99ece8aacd47d55ee7a91a506412
SRC="packages/web/src/lib/editor-history.ts packages/web/src/lib/action-log.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx"
CASES=src/stores/__tests__/zz-lab-history-with-a-colleague.test.ts
SESSIONS=src/stores/__tests__/zz-lab-history-without-a-break.test.ts
LEAVING=src/stores/__tests__/zz-lab-last-step-before-another-layout.test.ts
put() { lab_probe last-step-before-another-layout.test.ts "packages/web/$LEAVING"; }
lab_probe history-with-a-colleague.test.ts "packages/web/$CASES"
lab_step named-cases - packages/web npx vitest run "$CASES"
lab_probe history-without-a-break.test.ts "packages/web/$SESSIONS"
lab_step unbroken-chain - packages/web npx vitest run "$SESSIONS"
put
lab_step another-layout-opened - packages/web npx vitest run "$LEAVING"
lab_old "$OLD" $SRC
put
lab_step another-layout-opened-before-the-change - packages/web npx vitest run "$LEAVING"
put
lab_step another-layout-opened-once-more - packages/web npx vitest run "$LEAVING"
lab_note "the suites of the store, its history and its live room: each must pass"
lab_step own-suites - packages/web npx vitest run \
  src/stores/__tests__/editor-store-history-steps.test.ts src/stores/__tests__/editor-store-action-log.test.ts \
  src/stores/__tests__/editor-store-leaving.test.ts src/stores/__tests__/editor-store-preview-routes.test.ts \
  src/stores/__tests__/editor-store-guest-notes.test.ts src/stores/__tests__/editor-store-recorder-reset.test.ts \
  src/stores/__tests__/editor-store-request-ownership.test.ts src/stores/__tests__/editor-store-live.test.ts
