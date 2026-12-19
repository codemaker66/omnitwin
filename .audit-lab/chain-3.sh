#!/usr/bin/env bash
# The heads before, under this head's judge. The head before the kept-table round (its store and rules of unheard
# saves): the kept-work order fails (the judge's fail-first), and the twenty thousand are counted. The head before
# the removal rule: the twenty thousand counted, so the two sides of that rule can be set side by side (put-back
# tables taken away there; people's own removals given up here). Every step is read for its counts.
set -u
. .audit-lab/lib.sh
BEFORE=5e32b2f7ab3df013971938d97355d0ded17054d7
BEFORE_REMOVALS=39ff06cd041470c8913b73015290ec3d27f63cee
WEB=packages/web/src
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
mkdir -p "$LAB_OUT/notes"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step kept-sessions-on-the-head-before - packages/web env LAB_VARIANT=kept-head-before LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=3000 timeout 500 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step sessions-on-the-head-before - packages/web env LAB_VARIANT=head-before LAB_SESSIONS=10000 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 800 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_old "$BEFORE_REMOVALS" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step sessions-before-the-removal-rule - packages/web env LAB_VARIANT=before-removal-rule LAB_SESSIONS=10000 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 800 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
