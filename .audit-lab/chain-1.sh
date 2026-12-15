#!/usr/bin/env bash
# Ten things a planner does beside a colleague, as the page is left, with a slow save, with the clock changed and
# with another layout opened: is each in the change history? On the change, on the code before it, and with three
# small cures.
set -u
. .audit-lab/lib.sh
OLD=ec5614608e5e99ece8aacd47d55ee7a91a506412
SRC="packages/web/src/lib/editor-history.ts packages/web/src/lib/action-log.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx"
CASES=src/stores/__tests__/zz-lab-history-with-a-colleague.test.ts
put() { lab_probe history-with-a-colleague.test.ts "packages/web/$CASES"; }
put
lab_step named-cases - packages/web npx vitest run "$CASES"
lab_old "$OLD" $SRC
put
lab_step named-cases-before-the-change - packages/web npx vitest run "$CASES"
put
lab_step named-cases-with-three-cures three-cures-together packages/web npx vitest run "$CASES"
