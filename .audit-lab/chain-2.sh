#!/usr/bin/env bash
# The generated sessions on this head, under the judge that keeps its own record. Twenty thousand (10,000 seeds on two
# grounds, and the seven that once ended wrong): every odd one printed by seed, ground and kinds, with any save that
# changed a table its person had no act on; the step fails on any session not known for an older cause, on a table
# stored twice, a stray row, anything unplanned or too few moves through the scene. Then three thousand of the
# kept-work order and two thousand of a table held while the other takes it away and puts it back: none may fail.
# Then the kept-work order with this round's rule taken out: it fails. Each step has a limit; together under 40 minutes.
set -u
. .audit-lab/lib.sh
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
mkdir -p "$LAB_OUT/notes"
lab_step sessions-on-this-head-odd-seeds - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=10000 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 bash -c 'timeout 900 npx vitest run --reporter=verbose "$0" -t "answers are lost" > "$LAB_OUT/notes/wide-run-this-head.txt" 2>&1; tail -n 40 "$LAB_OUT/notes/wide-run-this-head.txt"; node ../../.audit-lab/odd-seeds.mjs "$LAB_OUT/notes/identity-sessions-this-head.jsonl" "$LAB_OUT/notes/wide-run-this-head.txt"' "$SESSIONS"
lab_step kept-sessions-on-this-head - packages/web env LAB_VARIANT=kept-this-head LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=3000 timeout 600 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
lab_step held-sessions-on-this-head - packages/web env LAB_VARIANT=held LAB_SESSIONS=1 LAB_HELD_SESSIONS=2000 LAB_KEPT_SESSIONS=1 timeout 450 npx vitest run --reporter=verbose "$SESSIONS" -t "holding a table"
lab_note "the kept-work order with an identity read for a piece the page no longer has: the step below fails"
lab_step kept-sessions-identity-read-for-a-gone-piece an-identity-read-for-a-piece-the-page-no-longer-has packages/web env LAB_VARIANT=kept-rule-out LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=500 timeout 300 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
