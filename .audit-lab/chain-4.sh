#!/usr/bin/env bash
# Twenty thousand generated sessions of two people on one layout, with the seven sessions that once ended wrong, and two
# thousand of one person holding a table while the other takes it away and puts it back, at least one in ten meeting
# that moment. Then the held sessions and the named ones with their rules taken out: every one of those steps fails.
set -u
. .audit-lab/lib.sh
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
lab_step sessions-on-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=10000 LAB_HELD_SESSIONS=2000 timeout 1500 npx vitest run --reporter=verbose "$SESSIONS"
lab_note "rules taken out over the generated sessions: every step below fails"
lab_step held-sessions-put-back-copy-takes-its-row a-put-back-copy-takes-its-row-while-the-row-may-be-gone packages/web env LAB_VARIANT=copy-takes-its-row LAB_SESSIONS=1 LAB_HELD_SESSIONS=200 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "holding a table"
lab_step named-sessions-random-replacement a-random-replacement-again packages/web env LAB_VARIANT=random-replacement LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step named-sessions-keep-mine-fresh-identity keep-mine-brings-a-piece-back-under-a-fresh-identity packages/web env LAB_VARIANT=fresh-identity LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step named-sessions-row-beside-its-copy a-yielded-row-stands-beside-its-own-copy packages/web env LAB_VARIANT=beside-its-copy LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step sessions-never-reloading-a-failed-page a-failed-reload-never-reloaded-again packages/web env LAB_VARIANT=failed-reload-never-again LAB_SESSIONS=10000 LAB_HELD_SESSIONS=1 timeout 1200 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
