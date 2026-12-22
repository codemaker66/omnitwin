#!/usr/bin/env bash
# The generated sessions on this head, under the judge that keeps its own record, lets the later act stand and counts a
# put-back by the person's act. Twenty thousand (10,000 seeds on two grounds and the seven once wrong), every odd one
# printed by seed, ground and kinds; five thousand more with one of the two never admitted to the live room; the first
# few with a put-back taken away, written over or stored twice told whole, and thirty-two chosen ones; three thousand of
# the kept-work order; two thousand of a table held while the other takes it away; then the kept-work order with the
# identity rule and the reading of the marks both taken out (it fails: either of the two covers it alone). After each, one
# line of the counts that decide.
# Told whole as well: two sessions with one of the two never admitted to the room (820 and 1952, one grid), and among the
# chosen ones the session a table one person alone touched ends wrong in on the head before this round (5559 own ground).
# The first six sessions of each family with a removal given up to a change since are told whole too, and the tag in the
# counts says what the change was. Ten thousand sessions of the wide family (the moves of the later orders added, on dice
# of their own) follow the five thousand with one of the two outside the room; the counts of every family say how many
# sessions met each of the five orders, how many of those ended losing a table or work, and how many came to at least half of an order or all but its last step; the sessions that came within one step of a long order are told whole, as are those with a change left unexplained after a step back that a refusal took back.
# Every odd session is then played again on master's planner (the same turns on the same named tables, fates and ids
# taken), and the key of odd seeds lists only sessions master shows too.
set -u
. .audit-lab/lib.sh
MASTER=4ed337cba388b7ae1a0eceec5ef28e6170fbf31d
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/lib/editor-history.ts $WEB/lib/editor-save-status.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts $WEB/components/editor/EditorBridge.tsx"
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
TOLD="4874 own ground,29 own ground,2629 one grid,589 own ground,1101 one grid,269 own ground,360 one grid,491 one grid,502 own ground,538 one grid,74 own ground,838 one grid,927 one grid,1036 own ground,1498 own ground,191 one grid,2580 one grid,2740 own ground,2992 own ground,2847 one grid,5124 one grid,5352 one grid,6899 one grid,7466 one grid,2711 own ground,3328 own ground,6433 one grid,6749 own ground,1211 one grid,1717 one grid,2502 one grid,5187 own ground,5559 own ground,7242 own ground,9123 own ground"
# Sessions with one of the two never admitted to the room, told whole on each planner: one that ended with a table one person
# alone touched wrong on the head before this round and not on 5e32b2f7a, and the one written over by a put-back.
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
lab_note "the kept-work order with an identity read for a piece the page no longer has and no mark read: the step below fails"
lab_step kept-sessions-with-both-rules-out the-mark-never-read-and-an-identity-for-a-gone-piece packages/web env LAB_VARIANT=kept-rule-out LAB_SESSIONS=1 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=500 timeout 250 npx vitest run --reporter=verbose "$SESSIONS" -t "kept work"
lab_note "every odd session of this head played again on master's planner (the same turns, fates and ids taken), set beside it: read, not passed"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step odd-sessions-played-on-master - packages/web env LAB_VARIANT=master-replay LAB_REPLAY="$LAB_OUT/notes/identity-scripts-this-head.jsonl" LAB_STORIES=1000 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1 bash -c 'timeout 300 npx vitest run --reporter=verbose "$0" -t "answers are lost" > "$LAB_OUT/notes/replay-master.txt" 2>&1; tail -n 5 "$LAB_OUT/notes/replay-master.txt"; node ../../.audit-lab/same-on-master.mjs "$LAB_OUT/notes/identity-sessions-this-head.jsonl" "$LAB_OUT/notes/identity-sessions-master-replay.jsonl"' "$SESSIONS"
