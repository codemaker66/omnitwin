#!/usr/bin/env bash
# A save stored while its answer was lost: the named cases, the rules of the new module and the generated sessions,
# on the change and on the default branch's store; what remains, measured; then ten times as many sessions on both.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
BEFORE="packages/web/src/stores/editor-store.ts packages/web/src/lib/saved-layout-content.ts"
NAMED=src/lib/layout-live/__tests__/live-unheard-save.test.ts
SESSIONS=src/lib/layout-live/__tests__/live-unheard-save-sessions.test.ts
RULES=src/lib/__tests__/unheard-save.test.ts
lab_note "the change"
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-an-unanswered-save - packages/web npx vitest run --reporter=verbose "$RULES"
lab_step generated-sessions - packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_probe remaining-cases.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-remaining-cases.test.ts
lab_step what-remains - packages/web npx vitest run --reporter=verbose src/lib/layout-live/__tests__/zz-lab-remaining-cases.test.ts
lab_note "the default branch: the same cases, the store and the comparison taken as they were"
lab_old "$MASTER" $BEFORE
lab_step named-cases-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_old "$MASTER" $BEFORE
lab_step generated-sessions-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_note "six hundred sessions of each kind"
lab_step many-sessions ten-times-the-generated-sessions packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_old "$MASTER" $BEFORE
lab_step many-sessions-on-the-default-branch ten-times-the-generated-sessions packages/web npx vitest run --reporter=verbose "$SESSIONS"
