#!/usr/bin/env bash
# The same session over the source as the commit before had it, and over the code before the change.
set -u
. .audit-lab/lib.sh
OLD=ec5614608e5e99ece8aacd47d55ee7a91a506412
SRC="packages/web/src/lib/editor-history.ts packages/web/src/lib/action-log.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx"
lab_step hunt-on-the-commit-before cursor-and-the-step-rules-the-commit-before-had packages/web bash -c 'node ../../.audit-lab/make-hunt-probe.mjs shrink && npx vitest run src/stores/__tests__/zz-lab-hunt-history.test.ts'
lab_old "$OLD" $SRC
lab_step hunt-on-the-code-before-the-change - packages/web bash -c 'node ../../.audit-lab/make-hunt-probe.mjs shrink && npx vitest run src/stores/__tests__/zz-lab-hunt-history.test.ts'
