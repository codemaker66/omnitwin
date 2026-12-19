#!/usr/bin/env bash
# Master's planner (the base of this change, e2ff4b4a6: its store, its device copy, its saved-layout reading, its API
# client and its live room) under this round's judge, for the counts set beside this head's: three thousand of the
# kept-work order, then the twenty thousand sessions, every odd one printed. Both steps are read, not passed. Each step
# has a limit; together under 40 minutes.
set -u
. .audit-lab/lib.sh
MASTER=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
mkdir -p "$LAB_OUT/notes"
lab_note "master's planner: both steps are read for their counts"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step kept-sessions-on-master - packages/web env LAB_VARIANT=kept-master LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=3000 timeout 900 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step sessions-on-master-odd-seeds - packages/web env LAB_VARIANT=master LAB_SESSIONS=10000 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 bash -c 'timeout 1200 npx vitest run --reporter=verbose "$0" -t "answers are lost" > "$LAB_OUT/notes/wide-run-master.txt" 2>&1; tail -n 40 "$LAB_OUT/notes/wide-run-master.txt"; node ../../.audit-lab/odd-seeds.mjs "$LAB_OUT/notes/identity-sessions-master.jsonl" "$LAB_OUT/notes/wide-run-master.txt"' "$SESSIONS"
