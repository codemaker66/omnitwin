#!/usr/bin/env bash
# The identities' generated sessions, the same seeds, on the live client that reads only when something is new: twenty
# thousand on two grounds, five thousand with one of the two outside the room, ten thousand of the wide family, three
# thousand of the kept-work order, two thousand of a table held. After each, one line of the counts that decide.
set -u
. .audit-lab/lib.sh
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
TOLD="4874 own ground,29 own ground,2629 one grid,589 own ground,1101 one grid,269 own ground,360 one grid,491 one grid,502 own ground,538 one grid,74 own ground,838 one grid,927 one grid,1036 own ground,1498 own ground,191 one grid,2580 one grid,2740 own ground,2992 own ground,2847 one grid,5124 one grid,5352 one grid,6899 one grid,7466 one grid,2711 own ground,3328 own ground,6433 one grid,6749 own ground,1211 one grid,1717 one grid,2502 one grid,5187 own ground,5559 own ground,7242 own ground,9123 own ground"
TOLD_OUTSIDE="820 one grid,1952 one grid,1327 own ground,1327 one grid,2363 one grid"
decides() { lab_note "$(node .audit-lab/what-decides.mjs "$LAB_OUT/logs/$LAB_CHAIN-$1.log")"; }
mkdir -p "$LAB_OUT/notes"
lab_step sessions-on-this-head-odd-seeds - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=10000 LAB_STORIES=100 LAB_RECORD=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 bash -c 'timeout 700 npx vitest run --reporter=verbose "$0" -t "answers are lost" > "$LAB_OUT/notes/wide-run-this-head.txt" 2>&1; tail -n 40 "$LAB_OUT/notes/wide-run-this-head.txt"; node ../../.audit-lab/odd-seeds.mjs "$LAB_OUT/notes/identity-sessions-this-head.jsonl" "$LAB_OUT/notes/wide-run-this-head.txt"' "$SESSIONS"
decides sessions-on-this-head-odd-seeds
lab_step sessions-with-one-outside-the-room - packages/web env LAB_VARIANT=this-head LAB_OUTSIDE_SESSIONS=2500 LAB_STORIES=40 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 400 npx vitest run --reporter=verbose "$SESSIONS" -t "never admitted to the live room"
decides sessions-with-one-outside-the-room
lab_step wide-sessions-on-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=0 LAB_OUTSIDE_SESSIONS=0 LAB_WIDE_SESSIONS=5000 LAB_STORIES=60 timeout 1200 npx vitest run --reporter=verbose "$SESSIONS" -t "the moves of the later orders"
decides wide-sessions-on-this-head
PUT_BACKS=$(node .audit-lab/put-back-seeds.mjs "$LAB_OUT/notes/identity-sessions-this-head.jsonl" 6)
lab_step put-backs-told - packages/web env LAB_VARIANT=put-backs-this-head LAB_SEEDS="$PUT_BACKS" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 200 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
PUT_BACKS=$(node .audit-lab/put-back-seeds.mjs "$LAB_OUT/notes/identity-sessions-this-head-outside-the-room.jsonl" 6)
lab_step put-backs-told-outside-the-room - packages/web env LAB_VARIANT=put-backs-this-head LAB_SEEDS="$PUT_BACKS" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 200 npx vitest run --reporter=verbose "$SESSIONS" -t "never admitted to the live room"
lab_step outside-sessions-told - packages/web env LAB_VARIANT=outside-told-this-head LAB_SEEDS="$TOLD_OUTSIDE" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 200 npx vitest run --reporter=verbose "$SESSIONS" -t "never admitted to the live room"
lab_step chosen-sessions-told - packages/web env LAB_VARIANT=chosen-this-head LAB_SEEDS="$TOLD" LAB_STORIES=100 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 timeout 200 npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step kept-sessions-on-this-head - packages/web env LAB_VARIANT=kept-this-head LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=3000 timeout 500 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
decides kept-sessions-on-this-head
lab_step held-sessions-on-this-head - packages/web env LAB_VARIANT=held LAB_SESSIONS=1 LAB_HELD_SESSIONS=2000 LAB_KEPT_SESSIONS=1 timeout 400 npx vitest run --reporter=verbose "$SESSIONS" -t "holding a table"
