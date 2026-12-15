#!/usr/bin/env bash
# Generated sessions with saves that take time, a colleague in the same layout and saves that meet theirs. The judge
# follows every piece through the history and says where the chain breaks. On the change as it now stands.
set -u
. .audit-lab/lib.sh
SESSIONS=src/stores/__tests__/zz-lab-history-without-a-break.test.ts
lab_probe history-without-a-break.test.ts "packages/web/$SESSIONS"
lab_step unbroken-chain - packages/web npx vitest run "$SESSIONS"
