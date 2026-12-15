#!/usr/bin/env bash
# The counting test again with its cases in another order (the counts must not depend on it), the editor store's
# live suites, eslint on the counting test and the web typecheck.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
SRC="packages/web/src/lib/layout-live/live-client.ts packages/web/src/lib/layout-live/live-document.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx"
COUNT=src/lib/layout-live/__tests__/live-client-requests.test.ts
lab_note "the counting test in another order, the source files taken as the default branch has them"
lab_old "$MASTER" $SRC
lab_step requests-in-another-order - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=20261215 "$COUNT"
lab_step editor-store-live - packages/web npx vitest run --reporter=verbose src/stores/__tests__/editor-store-live.test.ts src/stores/__tests__/editor-store-conflict-choice.test.ts
lab_step web-eslint-counting-test - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js "$COUNT"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
