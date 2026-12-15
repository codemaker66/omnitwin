#!/usr/bin/env bash
# Generated sessions with saves that take time, a colleague in the same layout and saves that meet theirs. The judge
# follows every piece through the history and says where the chain breaks.
set -u
. .audit-lab/lib.sh
OLD=ec5614608e5e99ece8aacd47d55ee7a91a506412
SRC="packages/web/src/lib/editor-history.ts packages/web/src/lib/action-log.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx"
SESSIONS=src/stores/__tests__/zz-lab-history-without-a-break.test.ts
put() { lab_probe history-without-a-break.test.ts "packages/web/$SESSIONS"; }
put
lab_step unbroken-chain - packages/web npx vitest run "$SESSIONS"
put
lab_step unbroken-chain-with-three-cures three-cures-together packages/web npx vitest run "$SESSIONS"
put
lab_step unbroken-chain-with-dropped-steps-unsent a-step-dropped-for-someone-else-is-never-sent packages/web npx vitest run "$SESSIONS"
lab_old "$OLD" $SRC
put
lab_step unbroken-chain-before-the-change - packages/web npx vitest run "$SESSIONS"
