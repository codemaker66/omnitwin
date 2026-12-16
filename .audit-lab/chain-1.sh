#!/usr/bin/env bash
# The planner's named cases and rules on this head and on the default branch's planner; a change made over a
# colleague's live change, on both; the guest-note and refused-clear suites; and the earlier reviewer's sixteen cases
# and fifteen hundred sessions of two people moving and taking away their own tables, as the yardstick, judged on every
# wrong table (one gone, one left behind, one too many).
set -u
. .audit-lab/lib.sh
MASTER=7d0cc735da6fdb73ce3ba4aab83ee1f87d592300
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
NAMED=src/lib/layout-live/__tests__/piece-identity.test.ts
RULES=src/lib/__tests__/unheard-save.test.ts
OVER=src/lib/layout-live/__tests__/changed-over-colleague.test.ts
lab_note "this head"
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-own-pieces - packages/web npx vitest run --reporter=verbose "$RULES"
lab_step changed-over-a-colleague - packages/web npx vitest run --reporter=verbose "$OVER" src/lib/layout-live/__tests__/live-document.test.ts
lab_step guest-notes-and-refused-clears - packages/web npx vitest run --reporter=verbose src/stores/__tests__/editor-store-guest-notes.test.ts src/components/planner-chrome/__tests__/slate-refused-clear.test.tsx
lab_note "the default branch's planner under this head's cases: each must fail where it names"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step named-cases-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step changed-over-a-colleague-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$OVER"
lab_note "the yardstick: the earlier reviewer's cases and sessions, on this head, every wrong table counted"
lab_probe yardstick-named-cases.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-yardstick-named-cases.test.ts
lab_step yardstick-named-cases - packages/web env LAB_VARIANT=piece-identity npx vitest run --reporter=verbose src/lib/layout-live/__tests__/zz-lab-yardstick-named-cases.test.ts
lab_probe yardstick-moving-sessions.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-yardstick-moving-sessions.test.ts
lab_step yardstick-moving-sessions - packages/web env LAB_VARIANT=piece-identity timeout 1500 npx vitest run --reporter=verbose src/lib/layout-live/__tests__/zz-lab-yardstick-moving-sessions.test.ts
lab_probe yardstick-moving-sessions.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-yardstick-moving-sessions.test.ts
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step yardstick-moving-sessions-on-the-default-branch - packages/web env LAB_VARIANT=default-branch timeout 1500 npx vitest run --reporter=verbose src/lib/layout-live/__tests__/zz-lab-yardstick-moving-sessions.test.ts
