#!/usr/bin/env bash
# The planner step of piece identities, the steps that decide most: the typecheck, the named cases, the suites of the
# editor store, then generated sessions of two people on this head, against an API that ignores identities, on the
# default branch's planner, and with two faults planted that the sessions' judge must see.
set -u
. .audit-lab/lib.sh
MASTER=7d0cc735da6fdb73ce3ba4aab83ee1f87d592300
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
L=src/lib/layout-live/__tests__
SESSIONS=$L/piece-identity-sessions.test.ts
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step named-cases - packages/web npx vitest run --reporter=verbose $L/piece-identity.test.ts
lab_step changed-over-a-colleague - packages/web npx vitest run --reporter=verbose $L/changed-over-colleague.test.ts $L/live-document.test.ts $L/live-client.test.ts
lab_step editor-store-and-guest-notes - packages/web npx vitest run src/stores/__tests__/editor-store src/__tests__/editor-store.test.ts src/components/planner-chrome/__tests__/slate-refused-clear.test.tsx
lab_step sessions-on-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=300 timeout 1200 npx vitest run "$SESSIONS"
lab_step sessions-against-an-older-api - packages/web env LAB_VARIANT=older-api LAB_OLD_API=1 LAB_SESSIONS=100 timeout 900 npx vitest run "$SESSIONS"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step sessions-on-the-default-branch - packages/web env LAB_VARIANT=default-branch LAB_SESSIONS=300 timeout 1200 npx vitest run "$SESSIONS"
lab_note "two faults planted: each must fail"
lab_step answer-fails-by-itself-generated an-answer-that-fails-by-itself packages/web env LAB_VARIANT=answer-fails LAB_SESSIONS=20 npx vitest run "$SESSIONS"
lab_step answered-piece-made-here-generated an-answered-piece-still-counts-as-made-here packages/web env LAB_VARIANT=answered-made-here LAB_SESSIONS=150 timeout 900 npx vitest run "$SESSIONS"
