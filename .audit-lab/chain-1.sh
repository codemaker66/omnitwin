#!/usr/bin/env bash
# The generated sessions of two people on one layout, with their stronger judge: the typecheck and eslint on the two
# files that changed, the named cases that share the stand-in, the sessions on this head and on the default branch's
# planner, and three faults planted: one the sessions must see, and two the named cases must see (the sessions beside
# them, to show whether they do too).
set -u
. .audit-lab/lib.sh
MASTER=7d0cc735da6fdb73ce3ba4aab83ee1f87d592300
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
L=src/lib/layout-live/__tests__
SESSIONS=$L/piece-identity-sessions.test.ts
NAMED=$L/piece-identity.test.ts
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step eslint-the-two-files - packages/web bash ../../.audit-lab/eslint-in-groups.sh "$SESSIONS" "$L/stand-in-layout.ts"
lab_step cases-that-share-the-stand-in - packages/web npx vitest run $NAMED $L/changed-over-colleague.test.ts
lab_step sessions-on-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=300 timeout 1200 npx vitest run "$SESSIONS"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step sessions-on-the-default-branch - packages/web env LAB_VARIANT=default-branch LAB_SESSIONS=300 timeout 1200 npx vitest run "$SESSIONS"
lab_note "faults planted: the named steps must fail, and so must the first generated one"
lab_step answer-fails-by-itself-generated an-answer-that-fails-by-itself packages/web env LAB_VARIANT=answer-fails LAB_SESSIONS=20 npx vitest run "$SESSIONS"
lab_step answered-piece-made-here an-answered-piece-still-counts-as-made-here packages/web npx vitest run $NAMED src/lib/__tests__/unheard-save.test.ts
lab_step answered-piece-made-here-generated an-answered-piece-still-counts-as-made-here packages/web env LAB_VARIANT=answered-made-here LAB_SESSIONS=300 timeout 1200 npx vitest run "$SESSIONS"
lab_step document-given-the-row the-document-given-the-row packages/web npx vitest run $NAMED
lab_step document-given-the-row-generated the-document-given-the-row packages/web env LAB_VARIANT=document-given-the-row LAB_SESSIONS=300 timeout 1200 npx vitest run "$SESSIONS"
