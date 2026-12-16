#!/usr/bin/env bash
# The generated sessions that once ended wrong, all of them, on this head: the twenty of the brief, the three "Show
# their version" sessions and the piece identities' own (they must end clean and settled, the step exits 0). Each
# rule's planted fault over them (each step must fail; its summary names the sessions). The tab sessions with a
# removal dropped unsaid (should fail where such a session is met). The piece identities' held sessions, with their
# two faults. The suites of generated sessions as they run every time.
set -u
. .audit-lab/lib.sh
W=src/lib/layout-live/__tests__
SESSIONS=$W/piece-identity-sessions.test.ts
once() { lab_step "$1" "$2" packages/web env LAB_VARIANT="$1" LAB_SESSIONS=0 LAB_HELD_SESSIONS=1 timeout 900 npx vitest run "$SESSIONS" -t "answers are lost"; }
lab_note "every session once wrong: must exit 0"
once once-wrong-all -
lab_note "each rule's fault over them: each step must fail"
once once-wrong-question-cleared question-cleared-before-their-version
once once-wrong-yield-kept-after-removal yield-kept-after-removal
once once-wrong-kept-copy-forgets kept-copy-forgets-what-was-sent
once once-wrong-failed-reload-acted-on a-failed-reload-is-acted-on
once once-wrong-random-replacement a-random-replacement-again
once once-wrong-keep-mine-fresh-identity keep-mine-brings-a-piece-back-under-a-fresh-identity
once once-wrong-row-beside-its-copy a-yielded-row-stands-beside-its-own-copy
lab_note "tab sessions with a removal dropped unsaid: should fail where a tab took away a table another tab dressed before"
lab_step tabs-removal-settled removal-settled-for-the-colleague packages/web env LAB_VARIANT=tabs-removal-settled LAB_SESSIONS=1500 timeout 1200 npx vitest run $W/kept-copies-sessions.test.ts
lab_note "the held sessions: the first exits 0 with no failure at all, the two with a rule taken out fail (a third, in chain 4)"
lab_step held-sessions - packages/web env LAB_VARIANT=held LAB_SESSIONS=1 LAB_HELD_SESSIONS=2000 timeout 1200 npx vitest run "$SESSIONS" -t "holding a table"
lab_step held-sessions-copy-takes-its-row a-put-back-copy-takes-its-row-while-the-row-may-be-gone packages/web env LAB_VARIANT=copy-takes-its-row LAB_SESSIONS=1 LAB_HELD_SESSIONS=200 timeout 600 npx vitest run "$SESSIONS" -t "holding a table"
lab_step held-sessions-later-move-lost a-move-of-the-put-back-copy-leaves-its-row-given-up packages/web env LAB_VARIANT=later-move-lost LAB_SESSIONS=1 LAB_HELD_SESSIONS=400 timeout 600 npx vitest run "$SESSIONS" -t "holding a table"
lab_note "the suites of generated sessions as they run every time: must exit 0"
lab_step identity-sessions - packages/web npx vitest run "$SESSIONS"
lab_step tab-sessions - packages/web npx vitest run $W/kept-copies-sessions.test.ts
