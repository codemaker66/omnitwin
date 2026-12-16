#!/usr/bin/env bash
# Twenty thousand generated sessions of two people on one layout, with the seven sessions that once ended wrong. The
# run still shows sessions of three older causes, which the next change repairs; every odd session is printed with what
# was odd in it, and the step fails only on one not of those causes, or on anything unplanned. Then two thousand
# sessions of one person holding a table while the other takes it away, puts it back and sometimes moves it, at least
# one in ten meeting that moment. Then the generated sessions with rules taken out: every one of those steps fails.
set -u
. .audit-lab/lib.sh
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
mkdir -p "$LAB_OUT/notes"
lab_note "the older causes, allowed by seed: the question answered with the other version (15), a colleague's live change then a removal (8), a reload after a lost answer (4); all older than this change, repaired in the change that follows it"
lab_step sessions-on-this-head-odd-seeds - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=10000 LAB_HELD_SESSIONS=1 bash -c 'timeout 1500 npx vitest run --reporter=verbose "$0" -t "answers are lost" > "$LAB_OUT/notes/wide-run.txt" 2>&1; tail -n 40 "$LAB_OUT/notes/wide-run.txt"; node ../../.audit-lab/odd-seeds.mjs "$LAB_OUT/notes/identity-sessions-this-head.jsonl" "$LAB_OUT/notes/wide-run.txt"' "$SESSIONS"
lab_step held-sessions-on-this-head - packages/web env LAB_VARIANT=held LAB_SESSIONS=1 LAB_HELD_SESSIONS=2000 timeout 1200 npx vitest run --reporter=verbose "$SESSIONS" -t "holding a table"
lab_note "rules taken out over the generated sessions: every step below fails"
lab_step held-sessions-put-back-copy-takes-its-row a-put-back-copy-takes-its-row-while-the-row-may-be-gone packages/web env LAB_VARIANT=copy-takes-its-row LAB_SESSIONS=1 LAB_HELD_SESSIONS=200 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "holding a table"
lab_step held-sessions-later-move-lost a-move-of-the-put-back-copy-leaves-its-row-given-up packages/web env LAB_VARIANT=later-move-lost LAB_SESSIONS=1 LAB_HELD_SESSIONS=400 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "holding a table"
lab_step named-sessions-random-replacement a-random-replacement-again packages/web env LAB_VARIANT=random-replacement LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step named-sessions-keep-mine-fresh-identity keep-mine-brings-a-piece-back-under-a-fresh-identity packages/web env LAB_VARIANT=fresh-identity LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step named-sessions-row-beside-its-copy a-yielded-row-stands-beside-its-own-copy packages/web env LAB_VARIANT=beside-its-copy LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step sessions-never-reloading-a-failed-page a-failed-reload-never-reloaded-again packages/web env LAB_VARIANT=failed-reload-never-again LAB_SESSIONS=10000 LAB_HELD_SESSIONS=1 timeout 1200 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
