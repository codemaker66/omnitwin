#!/usr/bin/env bash
# The judge's sorting, on the head before this round (its store and its rules of unheard saves): fifty-four chosen sessions told whole (every act each person made, what the
# judge took it to be, and every revision stored with what it changed); the twenty thousand sessions counted by what
# each unexplained save repeats; a thousand of the kept-work order, each failing one told whole. Every step is read,
# not passed. Each step has a limit; together well under 40 minutes.
set -u
. .audit-lab/lib.sh
BEFORE=5e32b2f7ab3df013971938d97355d0ded17054d7
MASTER=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
CHOSEN="589 own ground,1101 one grid,1211 one grid,1539 own ground,1717 one grid,2502 one grid,2711 own ground,3063 one grid,3134 one grid,3324 one grid,3328 own ground,4874 own ground,5126 one grid,5187 own ground,6012 one grid,6433 one grid,6749 own ground,7073 own ground,7179 one grid,7331 own ground,7757 own ground,8124 own ground,8547 one grid,8580 own ground,9219 one grid,9421 own ground,4310 own ground,4346 own ground,6086 own ground,6119 one grid,9046 one grid,9568 own ground,9970 one grid,29 own ground,2629 one grid,74 own ground,122 own ground,157 one grid,189 one grid,201 one grid,212 own ground,231 own ground,265 own ground,269 own ground,280 own ground,161 one grid,191 one grid,298 own ground,300 own ground,408 own ground,695 own ground,742 one grid,767 one grid,946 one grid"
mkdir -p "$LAB_OUT/notes"
lab_note "the head before this round (its store and its rules of unheard saves): every step is read for its stories and counts"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step chosen-sessions-told - packages/web env LAB_VARIANT=chosen-head-before LAB_SEEDS="$CHOSEN" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step sessions-counted-by-repeat - packages/web env LAB_VARIANT=wide-head-before LAB_SESSIONS=10000 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 900 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step kept-sessions-told - packages/web env LAB_VARIANT=kept-head-before LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1000 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
