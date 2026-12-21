#!/usr/bin/env bash
# Master's planner (every planner file this change alters, as master has it) under this head's judge: three thousand of the kept-work order, the twenty thousand and the five thousand
# with one of the two never admitted to the live room counted, ten thousand of the wide family (the moves of the later
# orders added), one line of the counts after each, and the thirty-two chosen sessions told whole. Every step is read for
# its counts and stories.
set -u
. .audit-lab/lib.sh
MASTER=4ed337cba388b7ae1a0eceec5ef28e6170fbf31d
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/lib/editor-history.ts $WEB/lib/editor-save-status.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts $WEB/components/editor/EditorBridge.tsx"
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
TOLD="4874 own ground,29 own ground,2629 one grid,589 own ground,1101 one grid,269 own ground,360 one grid,491 one grid,502 own ground,538 one grid,74 own ground,838 one grid,927 one grid,1036 own ground,1498 own ground,191 one grid,2580 one grid,2740 own ground,2992 own ground,2847 one grid,5124 one grid,5352 one grid,6899 one grid,7466 one grid,2711 own ground,3328 own ground,6433 one grid,6749 own ground,1211 one grid,1717 one grid,2502 one grid,5187 own ground,5559 own ground"
TOLD_OUTSIDE="820 one grid,1952 one grid"
decides() { lab_note "$(node .audit-lab/what-decides.mjs "$LAB_OUT/logs/$LAB_CHAIN-$1.log")"; }
mkdir -p "$LAB_OUT/notes"
lab_note "work on a put-back given way to a live change of a table then taken away: none here by the planner's own rule; it gives a table put back an id of its own, so a colleague moves and takes away another row, and the person's stays as they left it"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step kept-sessions-on-master - packages/web env LAB_VARIANT=kept-master LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=3000 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
decides kept-sessions-on-master
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step sessions-on-master - packages/web env LAB_VARIANT=master LAB_SESSIONS=10000 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 900 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
decides sessions-on-master
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step one-outside-the-room-on-master - packages/web env LAB_VARIANT=master LAB_OUTSIDE_SESSIONS=2500 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 400 npx vitest run --reporter=verbose "$SESSIONS" -t "never admitted to the live room"
decides one-outside-the-room-on-master
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step wide-sessions-on-master - packages/web env LAB_VARIANT=master LAB_SESSIONS=0 LAB_OUTSIDE_SESSIONS=0 LAB_WIDE_SESSIONS=5000 LAB_STORIES=60 timeout 1200 npx vitest run --reporter=verbose "$SESSIONS" -t "the moves of the later orders"
decides wide-sessions-on-master
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step chosen-sessions-told-on-master - packages/web env LAB_VARIANT=chosen-master LAB_SEEDS="$TOLD" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 300 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step outside-sessions-told-on-master - packages/web env LAB_VARIANT=outside-told-master LAB_SEEDS="$TOLD_OUTSIDE" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 200 npx vitest run --reporter=verbose "$SESSIONS" -t "never admitted to the live room"
