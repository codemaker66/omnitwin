#!/usr/bin/env bash
# The cases that were lost and the rules that keep them, on the change and on the code before it.
set -u
. .audit-lab/lib.sh
STEPS=src/stores/__tests__/editor-store-history-steps.test.ts
UNITS="src/lib/__tests__/editor-history.test.ts src/lib/__tests__/action-log.test.ts"
LEAVE=src/components/editor/__tests__/editor-bridge-leave.test.tsx
REPLAY=src/stores/__tests__/editor-store-history-replay.test.ts
OLD=ec5614608e5e99ece8aacd47d55ee7a91a506412
SRC="packages/web/src/lib/editor-history.ts packages/web/src/lib/action-log.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx"
lab_note "the change"
lab_step history-steps - packages/web npx vitest run "$STEPS"
lab_step timeline-and-recorder - packages/web npx vitest run $UNITS
lab_step page-leave - packages/web npx vitest run "$LEAVE"
lab_step store-action-log - packages/web npx vitest run src/stores/__tests__/editor-store-action-log.test.ts src/stores/__tests__/editor-store-recorder-reset.test.ts src/stores/__tests__/editor-store-history.test.ts
lab_note "the code before the change: the same tests, the source files taken as they were"
lab_old "$OLD" $SRC
lab_step before-history-steps - packages/web npx vitest run "$STEPS"
lab_old "$OLD" $SRC
lab_step before-timeline-and-recorder - packages/web npx vitest run $UNITS
lab_old "$OLD" $SRC
lab_step before-page-leave - packages/web npx vitest run "$LEAVE"
lab_old "$OLD" $SRC
lab_step before-generated-replay - packages/web npx vitest run "$REPLAY"
lab_note "the whole web suite on the change as it now stands, first half"
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
