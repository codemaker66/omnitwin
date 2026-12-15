#!/usr/bin/env bash
# The repository's own tests of the undo timeline, the history and the live room with the three small cures in
# place: they should all still pass.
set -u
. .audit-lab/lib.sh
lab_step own-tests-with-three-cures three-cures-together packages/web npx vitest run \
  src/stores/__tests__/editor-store-history-steps.test.ts src/stores/__tests__/editor-store-history-replay.test.ts \
  src/stores/__tests__/editor-store-action-log.test.ts src/stores/__tests__/editor-store-recorder-reset.test.ts \
  src/stores/__tests__/editor-store-history.test.ts src/stores/__tests__/editor-store-live.test.ts \
  src/stores/__tests__/editor-store-guest-notes.test.ts src/lib/layout-live/__tests__/live-client.test.ts \
  src/lib/__tests__/editor-history.test.ts src/lib/__tests__/action-log.test.ts src/__tests__/action-log-contract.test.tsx \
  src/components/__tests__/SelectionSystem.history.test.tsx src/components/editor/__tests__/editor-bridge-leave.test.tsx
