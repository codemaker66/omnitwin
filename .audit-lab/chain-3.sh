#!/usr/bin/env bash
# Twenty thousand generated sessions of two people on one layout, the sessions once wrong after them. No session may
# end otherwise than its people left it, nor unsettled: the step exits 0. Every odd session is printed with what was odd.
set -u
. .audit-lab/lib.sh
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
mkdir -p "$LAB_OUT/notes"
lab_step two-people-wide - packages/web env LAB_VARIANT=two-people-wide-last LAB_SESSIONS=10000 LAB_HELD_SESSIONS=1 timeout 2600 npx vitest run "$SESSIONS" -t "answers are lost"
lab_note "every odd session of that run, with what was odd (the helper exits 1 for any not among the older causes it knows; on this head none should be there at all)"
lab_step odd-sessions-told - packages/web node ../../.audit-lab/odd-seeds.mjs "$LAB_OUT/notes/identity-sessions-two-people-wide-last.jsonl" "$LAB_OUT/logs/3-two-people-wide.log"
