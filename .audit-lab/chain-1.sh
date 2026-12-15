#!/usr/bin/env bash
# The counting test on the code as the default branch has it: what each change in a shared layout costs one
# planner, by request (save, history upload, read). Then the live client's and live document's own suites.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
SRC="packages/web/src/lib/layout-live/live-client.ts packages/web/src/lib/layout-live/live-document.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx"
COUNT=src/lib/layout-live/__tests__/live-client-requests.test.ts
lab_note "the counting test, the source files taken as the default branch has them"
lab_old "$MASTER" $SRC
lab_step requests-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$COUNT"
lab_step live-client-and-document - packages/web npx vitest run --reporter=verbose src/lib/layout-live/__tests__/live-client.test.ts src/lib/layout-live/__tests__/live-document.test.ts
