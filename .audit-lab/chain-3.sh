#!/usr/bin/env bash
# The head before this round (its store and its rules of unheard saves) under this round's judge. Three thousand of the
# kept-work order: the step fails, a page deleting the table a colleague kept with no act of its person's (this
# judge's fail-first). Then the twenty thousand sessions, every odd one printed, for the counts set beside this head's.
# Each step has a limit; together under 40 minutes.
set -u
. .audit-lab/lib.sh
BEFORE=5e32b2f7ab3df013971938d97355d0ded17054d7
WEB=packages/web/src
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
mkdir -p "$LAB_OUT/notes"
lab_note "the head before this round: the first step fails (its fail-first); the second is read for its counts"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step kept-sessions-on-the-head-before - packages/web env LAB_VARIANT=kept-head-before LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=3000 timeout 900 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step sessions-on-the-head-before-odd-seeds - packages/web env LAB_VARIANT=head-before LAB_SESSIONS=10000 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 bash -c 'timeout 1200 npx vitest run --reporter=verbose "$0" -t "answers are lost" > "$LAB_OUT/notes/wide-run-head-before.txt" 2>&1; tail -n 40 "$LAB_OUT/notes/wide-run-head-before.txt"; node ../../.audit-lab/odd-seeds.mjs "$LAB_OUT/notes/identity-sessions-head-before.jsonl" "$LAB_OUT/notes/wide-run-head-before.txt"' "$SESSIONS"
