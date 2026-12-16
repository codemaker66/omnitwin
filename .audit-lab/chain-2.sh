#!/usr/bin/env bash
# Generated sessions of two people, both acting on their own tables and each other's, while answers are lost, rooms
# drop, a page reloads and questions are answered either way: on this head, on the default branch's planner, on this
# head against an API that ignores identities, and with the over-a-colleague rule taken out. One summary line each,
# and up to forty failing sessions told. Then the first half of the whole web suite.
set -u
. .audit-lab/lib.sh
MASTER=7d0cc735da6fdb73ce3ba4aab83ee1f87d592300
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
lab_step sessions-on-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=300 timeout 1500 npx vitest run --reporter=verbose "$SESSIONS"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step sessions-on-the-default-branch - packages/web env LAB_VARIANT=default-branch LAB_SESSIONS=300 timeout 1500 npx vitest run --reporter=verbose "$SESSIONS"
lab_step sessions-against-an-older-api - packages/web env LAB_VARIANT=older-api LAB_OLD_API=1 LAB_SESSIONS=300 timeout 1500 npx vitest run --reporter=verbose "$SESSIONS"
lab_step sessions-without-the-over-a-colleague-rule over-a-colleague-rule-taken-out packages/web env LAB_VARIANT=without-the-over-a-colleague-rule LAB_SESSIONS=300 timeout 1500 npx vitest run --reporter=verbose "$SESSIONS"
lab_note "the whole web suite, first half"
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
