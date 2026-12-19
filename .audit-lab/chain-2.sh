#!/usr/bin/env bash
# The generated sessions on this head, under the judge that keeps its own record and lets the later act stand.
# Twenty thousand (10,000 seeds on two grounds and the seven once wrong), every odd one printed by seed, ground and
# kinds; thirty-two chosen sessions told whole; three thousand of the kept-work order; two thousand of a table held
# while the other takes it away; then the kept-work order with this round's identity rule taken out (it fails).
# This run is the one the odd-seeds key is made from: the key then lists every older session by seed and story.
set -u
. .audit-lab/lib.sh
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
TOLD="4874 own ground,29 own ground,2629 one grid,589 own ground,1101 one grid,269 own ground,360 one grid,491 one grid,502 own ground,538 one grid,74 own ground,838 one grid,927 one grid,1036 own ground,1498 own ground,191 one grid,2580 one grid,2740 own ground,2992 own ground,2847 one grid,5124 one grid,5352 one grid,6899 one grid,7466 one grid,2711 own ground,3328 own ground,6433 one grid,6749 own ground,1211 one grid,1717 one grid,2502 one grid,5187 own ground"
mkdir -p "$LAB_OUT/notes"
lab_step sessions-on-this-head-odd-seeds - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=10000 LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 bash -c 'timeout 800 npx vitest run --reporter=verbose "$0" -t "answers are lost" > "$LAB_OUT/notes/wide-run-this-head.txt" 2>&1; tail -n 40 "$LAB_OUT/notes/wide-run-this-head.txt"; node ../../.audit-lab/odd-seeds.mjs "$LAB_OUT/notes/identity-sessions-this-head.jsonl" "$LAB_OUT/notes/wide-run-this-head.txt"' "$SESSIONS"
lab_step chosen-sessions-told - packages/web env LAB_VARIANT=chosen-this-head LAB_SEEDS="$TOLD" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 200 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step kept-sessions-on-this-head - packages/web env LAB_VARIANT=kept-this-head LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=3000 timeout 500 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
lab_step held-sessions-on-this-head - packages/web env LAB_VARIANT=held LAB_SESSIONS=1 LAB_HELD_SESSIONS=2000 LAB_KEPT_SESSIONS=1 timeout 400 npx vitest run --reporter=verbose "$SESSIONS" -t "holding a table"
lab_note "the kept-work order with an identity read for a piece the page no longer has: the step below fails"
lab_step kept-sessions-identity-read-for-a-gone-piece an-identity-read-for-a-piece-the-page-no-longer-has packages/web env LAB_VARIANT=kept-rule-out LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=500 timeout 250 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
