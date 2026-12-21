#!/usr/bin/env bash
# The heads before, under this head's judge. The head before this round's two repairs (a history taking pieces off by the ids
# it healed them to; a waiting mark handed on to a row renamed while off the screen): the twenty thousand and the five
# thousand with one of the two never admitted to the live room counted, and the wide family. The head before the kept-table round (its store, rules of unheard saves and
# live client): the kept-work order fails (the judge's fail-first), and the twenty thousand and the five thousand with one of
# the two never admitted to the live room are counted. The head before the removal rule: the twenty thousand counted, so
# the two sides of that rule can be set side by side. Every step is read for its counts, one line of them after each. Told
# whole there too: one session a table one person alone touched ends wrong in on the head before this round (5559 own
# ground), and two with one of the two never admitted to the room (820 and 1952, one grid).
set -u
. .audit-lab/lib.sh
BEFORE=5e32b2f7ab3df013971938d97355d0ded17054d7
WEB=packages/web/src
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
TOLD_OUTSIDE="820 one grid,1952 one grid"
decides() { lab_note "$(node .audit-lab/what-decides.mjs "$LAB_OUT/logs/$LAB_CHAIN-$1.log")"; }
mkdir -p "$LAB_OUT/notes"
lab_step sessions-before-this-round - packages/web env LAB_VARIANT=before-this-round LAB_SESSIONS=10000 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 LAB_OLD_DIR=before-this-round LAB_TIMEOUT=800 bash ../../.audit-lab/with-old.sh "$SESSIONS" -t "answers are lost"
decides sessions-before-this-round
lab_step one-outside-the-room-before-this-round - packages/web env LAB_VARIANT=before-this-round LAB_OUTSIDE_SESSIONS=2500 LAB_SESSIONS=0 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 LAB_OLD_DIR=before-this-round LAB_TIMEOUT=400 bash ../../.audit-lab/with-old.sh "$SESSIONS" -t "never admitted to the live room"
decides one-outside-the-room-before-this-round
lab_step wide-sessions-before-this-round - packages/web env LAB_VARIANT=before-this-round LAB_SESSIONS=0 LAB_OUTSIDE_SESSIONS=0 LAB_WIDE_SESSIONS=5000 LAB_STORIES=60 LAB_OLD_DIR=before-this-round LAB_TIMEOUT=1200 bash ../../.audit-lab/with-old.sh "$SESSIONS" -t "the moves of the later orders"
decides wide-sessions-before-this-round
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/live-client.ts"
lab_step kept-sessions-on-the-head-before - packages/web env LAB_VARIANT=kept-head-before LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=3000 timeout 500 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
decides kept-sessions-on-the-head-before
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/live-client.ts"
lab_step sessions-on-the-head-before - packages/web env LAB_VARIANT=head-before LAB_SESSIONS=10000 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 800 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
decides sessions-on-the-head-before
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/live-client.ts"
lab_step one-outside-the-room-on-the-head-before - packages/web env LAB_VARIANT=head-before LAB_OUTSIDE_SESSIONS=2500 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 400 npx vitest run --reporter=verbose "$SESSIONS" -t "never admitted to the live room"
decides one-outside-the-room-on-the-head-before
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/live-client.ts"
lab_step outside-sessions-told-on-the-head-before - packages/web env LAB_VARIANT=outside-told-head-before LAB_SEEDS="$TOLD_OUTSIDE" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 200 npx vitest run --reporter=verbose "$SESSIONS" -t "never admitted to the live room"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/live-client.ts"
lab_step chosen-sessions-told-on-the-head-before - packages/web env LAB_VARIANT=chosen-head-before LAB_SEEDS="5559 own ground" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 200 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/live-client.ts"
lab_step wide-sessions-on-the-head-before - packages/web env LAB_VARIANT=head-before LAB_SESSIONS=0 LAB_OUTSIDE_SESSIONS=0 LAB_WIDE_SESSIONS=5000 LAB_STORIES=60 timeout 1200 npx vitest run --reporter=verbose "$SESSIONS" -t "the moves of the later orders"
decides wide-sessions-on-the-head-before
lab_step sessions-before-the-removal-rule - packages/web env LAB_VARIANT=before-removal-rule LAB_SESSIONS=10000 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 LAB_TIMEOUT=800 bash ../../.audit-lab/with-old.sh "$SESSIONS" -t "answers are lost"
decides sessions-before-the-removal-rule
