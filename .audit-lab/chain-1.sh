#!/usr/bin/env bash
# This head as code: lint and typechecks; the planner's named cases whole, which pass; the rules of its own pieces, the
# store, bridge and live-room suites beside them, and on PostgreSQL the batch saves of both routes, which pass. Then the
# cases that named how a table put back is lost, and those added since, as the planner stood before its put-backs
# were marked: twenty-eight of them fail there (by reading, the three of this round too), and so does the removal nobody undid; every other passes. What must go on as it is, passing; the nine on master's planner,
# passing: it keeps that work, under ids of its own; and the rest on master's planner, read for what this change alters.
# Then the generated sessions file as an ordinary run has it, passing; the same run with a planner whose save after a step
# back made while a save is out leaves a table out, failing; the same with one that changes the table the step went over
# (the judge must call that save one no act explains once the save the step was pressed over is refused), failing on the
# ordinary family and on the wide one, each on one session that is clean without the fault (the same sessions pass beside them,
# since the longer runs fail on the older sessions every head has); the judge's rule for a step back over a refusal is held by
# three cases played by hand with no planner, and by the judge taken out of true three ways, each failing the case that plays
# what it names; each rule taken out alone, the cases named for it failing; this round's three cases
# on the planner as it stood before this round, all three failing; the three before them on the planner before those, failing.
set -u
. .audit-lab/lib.sh
BEFORE=5e32b2f7ab3df013971938d97355d0ded17054d7
MASTER=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
S=src
NAMED=$S/lib/layout-live/__tests__/piece-identity.test.ts
SESSIONS=$S/lib/layout-live/__tests__/piece-identity-sessions.test.ts
RULES="$S/lib/__tests__/unheard-save.test.ts $S/lib/__tests__/replacement-identity.test.ts $S/lib/__tests__/name-based-uuid.test.ts $S/lib/__tests__/anonymous-planner-draft.test.ts $S/lib/__tests__/editor-history.test.ts"
HISTORY="$S/lib/__tests__/editor-history.test.ts"
KEPT="a table a colleague keeps, which the person had put back with Undo and taken away again before any save sent it"
LANDS="lands on the colleague's row when the person then puts it back with Undo"
REMOVED="a table the person took away, the save's answer lost, that a newer copy still holds"
PUT_BACK="stays when the colleague put it back"
NOBODY="is taken away again when two or more other saves came since"
ONE_SINCE="is taken away again when one other save is all that came since"
MARKED="a table someone put back after it was taken away"
NINE="a table someone put back after it was taken away keeps the work"
THROUGH="stands as the colleague left it through a step back, forward and back"
ADDED="stands as the person left it when the save with their work on it|stands as the colleague who put it back left it when|stands as the colleague left it through a step back|stands when it was put back just where|stands when putting it back left the whole layout|stands when it was a new table|stands when the page reloads between|stands when the page took the colleague's table|is the colleague's alone once|stands as the person has worked on it when their save failed|stays on the person's screen in the live room|goes with the colleague's removal in the live room|gives way to the colleague's live move|stands when the save that put it back went unheard|stands when it was a new table placed unheard"
OLD_PAGE_CASE="stays as the colleague kept it, with their work, when a page of the previous release"
TWO_PAGE_CASE="stands once, as the colleague kept it, when the person's step back returns it as itself"
SIBLING_CASE="stands once when the page reloads with it put back, the person keeps their version"
PREVIOUS_ROUND="$OLD_PAGE_CASE|$TWO_PAGE_CASE|$SIBLING_CASE"
JUDGE_BY_HAND="the judge's record of a step back over a save that never answered"
JUDGE_REFUSED="takes the step back for no act once another writer stored the revision first"
JUDGE_OWN_ATTEMPT="keeps the step back an act when the earlier attempt was the person's own"
JUDGE_PUT_BACK="keeps a table the step put back an act"
KEPT_FORWARD_CASE="keeps the person's work on it when they step back over the version they kept after a reload"
KEPT_BACK_CASE="stands as it opened when the person steps back over the version they kept after a reload"
LENT_MARK_CASE="goes when the colleague who kept it takes it away before reading the person's next save"
THIS_ROUND="$KEPT_FORWARD_CASE|$KEPT_BACK_CASE|$LENT_MARK_CASE"
TOLD="a removal that gives way to a colleague's change is told to the person"
OWN_MARK_CASE="goes when the person takes it away again, their first removal having never reached the store"
ONE_ID_UNITS="names one id on both sides"
GOES_ON="is taken away by a colleague who saw it stand|is taken away by a colleague whose page had read it put back|goes when the person who put it back takes it away again|stands once when the person's own removal of it was given up|stands as the later save has it when two people|stands as a colleague who chose to keep their version|is saved by nobody again once two people|leaves removed a table taken away and put back while a save was out"
# The whole group of cases about a table put back, with one rule taken out: the count beside it is what must fail.
rule_out() { lab_step "$1" "$2" packages/web npx vitest run --reporter=verbose "$NAMED" -t "$MARKED"; }
mkdir -p "$LAB_OUT/notes"
lab_note "this head: every step down to what-goes-on-as-it-is exits 0, but cases-before-the-mark: twenty-eight fail there, and by reading the three of this round too"
lab_step web-lint - . pnpm --filter @omnitwin/web lint
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-cases-lint - packages/api npx eslint src/__tests__/placed-object-batch-postgres.test.ts
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-own-pieces - packages/web npx vitest run --reporter=verbose $RULES
lab_step store-suites - packages/web npx vitest run --reporter=verbose $S/stores/__tests__/editor-store
lab_step bridge-suites - packages/web npx vitest run --reporter=verbose $S/components/editor/__tests__/editor-bridge $S/components/editor/__tests__/restored-work-autosave $S/components/editor/__tests__/ObjectNotePanel
lab_step live-room-suites - packages/web npx vitest run --reporter=verbose $S/lib/layout-live/__tests__/live-document.test.ts $S/lib/layout-live/__tests__/live-client.test.ts $S/lib/layout-live/__tests__/changed-over-colleague.test.ts
lab_step batch-saves-on-postgres - packages/api npx vitest run --reporter=verbose src/__tests__/placed-object-batch-postgres.test.ts
lab_step cases-before-the-mark - packages/web env LAB_OLD_DIR=before-the-mark bash ../../.audit-lab/with-old.sh "$NAMED"
lab_step what-goes-on-as-it-is - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$GOES_ON"
lab_note "the nine on master's planner: the step below passes, nine tests (it keeps that work, as a second row where two put it back)"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step the-nine-on-master - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$NINE"
lab_note "the rest on master's planner: read, not passed; each case that fails there says what this change alters"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step what-goes-on-on-master - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$GOES_ON"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step the-added-cases-on-master - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$ADDED"
lab_note "the sessions as an ordinary run has them: the step below passes (two sessions of an older cause are listed by seed and exact story)"
lab_step sessions-as-ci-runs-them - packages/web env LAB_VARIANT=ci-default npx vitest run --reporter=verbose "$SESSIONS"
lab_note "the same run with a planner whose next save after a step back made while a save is out leaves the document's first table out: the step below MUST FAIL, with saves no act of their person's explains"
lab_step sessions-with-a-table-left-out-after-a-step-back a-save-after-a-step-back-while-saving-leaves-a-table-out packages/web env LAB_VARIANT=ci-step-back-fault npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_note "the same with one whose save after a step back made while a save is out changes the table the step went over, on a session of each family that is clean without it (343 on one grid, 83 on one grid among the wide family's; in the longer runs the older sessions every head has would fail them with or without the fault): the steps below MUST FAIL, with a save no act of its person's explains, and the two after them, the same sessions on the planner as it stands, must pass"
lab_step sessions-with-a-step-back-changing-its-table a-save-after-a-step-back-while-saving-changes-that-table packages/web env LAB_VARIANT=ci-step-back-changes LAB_SEEDS="343 one grid" npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step wide-sessions-with-a-step-back-changing-its-table a-save-after-a-step-back-while-saving-changes-that-table packages/web env LAB_VARIANT=ci-step-back-changes LAB_SEEDS="83 one grid" npx vitest run --reporter=verbose "$SESSIONS" -t "the moves of the later orders"
lab_step the-same-session-without-the-fault - packages/web env LAB_VARIANT=ci-step-back-control LAB_SEEDS="343 one grid" npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step the-same-wide-session-without-the-fault - packages/web env LAB_VARIANT=ci-step-back-control LAB_SEEDS="83 one grid" npx vitest run --reporter=verbose "$SESSIONS" -t "the moves of the later orders"
lab_note "the same with a step back pressed while a retry is out over earlier attempts whose answer never came, on the same two sessions: the steps below MUST FAIL (both are caught by the judge's netting of a step back, none through the refusal that settles earlier attempts: that rule is held by the cases played by hand below)"
lab_step sessions-with-a-step-back-over-a-retry-changing-its-table a-save-after-a-step-back-over-a-retry-changes-that-table packages/web env LAB_VARIANT=ci-retry-step-back-changes LAB_SEEDS="343 one grid" npx vitest run --reporter=verbose "$SESSIONS" -t "answers are lost"
lab_step wide-sessions-with-a-step-back-over-a-retry-changing-its-table a-save-after-a-step-back-over-a-retry-changes-that-table packages/web env LAB_VARIANT=ci-retry-step-back-changes LAB_SEEDS="83 one grid" npx vitest run --reporter=verbose "$SESSIONS" -t "the moves of the later orders"
lab_note "the judge's own record of a step back over a save that never answered, played by hand with no planner (three cases: the step back taken back once another writer stored first, the person's own stored attempt never taken for another's, a table put back kept): the step below passes, three tests"
lab_step judge-cases-played-by-hand - packages/web npx vitest run --reporter=verbose "$SESSIONS" -t "$JUDGE_BY_HAND"
lab_note "the judge with a refusal that shows another writer stored first settling no earlier attempt: the step below fails, the case where the step back is taken back (one test)"
lab_step judge-refusal-settles-no-attempt a-refusal-that-names-another-writer-settles-no-attempt packages/web npx vitest run --reporter=verbose "$SESSIONS" -t "$JUDGE_REFUSED"
lab_note "the judge taking back a step that put a table back, as it takes back one that only changed a table: the step below fails, the case where the table is kept (one test)"
lab_step judge-put-back-taken-back a-table-put-back-taken-back-with-the-refused-save packages/web npx vitest run --reporter=verbose "$SESSIONS" -t "$JUDGE_PUT_BACK"
lab_note "the judge taking back every step back the refused save carried, a real change among them: the step below fails, the case where the person's own earlier attempt was stored (one test)"
lab_step judge-real-change-taken-back a-step-back-that-changed-the-table-taken-back-as-well packages/web npx vitest run --reporter=verbose "$SESSIONS" -t "$JUDGE_OWN_ATTEMPT"
lab_note "one rule of the put-backs taken out alone: of the thirty-nine cases, the number said beside each step fails (by reading, the three of this round change only the first count)"
lab_note "twenty: the nine, the colleague taking it away again after both put it back, the Undo after a removal given up, eight of the added, and the colleague's kept table an old page saved without its mark"
rule_out mark-never-read the-mark-never-read
lab_note "eleven: every case where the one taking it away had seen an earlier put-back, the save that never arrived, the two worked-on ones, and the put-back kept after a reload"
rule_out mark-the-same-every-time the-mark-the-same-every-time
lab_note "one: forward and back over the put-back once it was stored"
rule_out mark-from-the-screen the-mark-taken-from-the-piece-on-screen
lab_note "six: two put-backs that meet, the version kept over one, one made while a save was out, the bare one, the landed one, the reload after the merge"
rule_out marked-only-where-the-row-is-gone only-a-put-back-whose-row-is-gone-is-marked
lab_note "one: the person's own removal of their own unheard put-back, a colleague having saved something else since"
rule_out own-marks-not-known a-mark-of-the-pages-own-not-known-to-it
lab_note "five: two put-backs that meet, two of the bare ones, the person's own removal, as above, and the worked-on one out of the room"
rule_out refusal-drops-the-mark a-refusal-drops-the-waiting-mark
lab_note "five: the three bare ones, the step back with the newer copy read just after it, and the reload after the merge"
rule_out bare-put-back-keeps-its-place a-bare-put-back-keeps-its-own-place
lab_note "one: the step back, forward and back with the newer copy read just before the first"
rule_out landed-step-keeps-its-part a-landed-step-keeps-its-part-in-the-table
lab_note "two: the two reloads"
rule_out device-copy-without-the-marks the-copy-on-the-device-without-the-marks
lab_note "two: the worked-on put-back, out of the live room and in it"
rule_out worked-on-goes-with-the-removal a-worked-on-put-back-goes-with-the-removal
lab_note "one: the worked-on put-back in the live room"
rule_out live-removal-drawn a-live-removal-drawn-over-a-worked-on-put-back
lab_note "two: the put-back, and the new table, kept after a reload"
rule_out old-mark-after-a-reload a-table-sent-again-after-a-reload-under-a-mark-already-read
lab_note "one: the live move and the removal after it, told both times"
rule_out removal-not-told a-removal-of-the-selected-table-not-told
lab_note "each earlier rule taken out alone: every step below fails, one test each but the first of the removals, two"
lab_step identity-read-for-a-gone-piece an-identity-read-for-a-piece-the-page-no-longer-has packages/web npx vitest run --reporter=verbose "$NAMED" -t "$THROUGH"
lab_step step-back-beside-the-row a-step-back-beside-the-colleagues-row packages/web npx vitest run --reporter=verbose "$NAMED" -t "$LANDS"
lab_step removal-sent-again-over-a-put-back the-mark-never-read packages/web npx vitest run --reporter=verbose "$NAMED" -t "$PUT_BACK"
lab_step removal-given-up-two-revisions-on a-removal-given-up-two-revisions-on packages/web npx vitest run --reporter=verbose "$NAMED" -t "$NOBODY"
lab_step removal-given-up-one-revision-on a-removal-given-up-one-revision-on packages/web npx vitest run --reporter=verbose "$NAMED" -t "$ONE_SINCE"
lab_note "the previous round's rules taken out alone: each step below fails one test, the case named for it"
lab_step removal-over-a-changed-table a-removal-stands-over-a-table-changed-since packages/web npx vitest run --reporter=verbose "$NAMED" -t "$OLD_PAGE_CASE"
lab_step step-back-beside-a-row-on-screen a-step-back-beside-a-row-on-the-screen packages/web npx vitest run --reporter=verbose "$NAMED" -t "$TWO_PAGE_CASE"
lab_note "the landing of a healed copy on its own row, taken out together with a step taking pieces off by the ids it healed them to (since a step takes off what its entry recorded, the case no longer reaches the landing with no row standing, and either alone leaves one table): the step below fails, one test, two tables"
lab_step healed-copy-beside-its-row a-healed-copy-beside-its-own-row packages/web npx vitest run --reporter=verbose "$NAMED" -t "$SIBLING_CASE"
lab_note "this round's rules taken out alone: each step below fails the cases named for it (the step of a history taking pieces off by the ids it healed them to, two cases and two of the history's own; the mark handed on to a row renamed off the screen, one case)"
lab_step step-taken-off-by-healed-ids a-step-takes-pieces-off-by-the-healed-ids packages/web npx vitest run --reporter=verbose "$NAMED" -t "$KEPT_FORWARD_CASE|$KEPT_BACK_CASE"
lab_step history-taken-off-by-healed-ids a-step-takes-pieces-off-by-the-healed-ids packages/web npx vitest run --reporter=verbose "$HISTORY" -t "$ONE_ID_UNITS"
lab_step mark-handed-on-to-a-renamed-row a-waiting-mark-handed-on-to-a-row-renamed-while-off-the-screen packages/web npx vitest run --reporter=verbose "$NAMED" -t "$LENT_MARK_CASE"
lab_note "the person's own stored mark dropped though the row holds it: the step below fails, one test, the removal they make again given up"
lab_step own-mark-dropped a-waiting-mark-dropped-though-the-row-holds-it packages/web npx vitest run --reporter=verbose "$NAMED" -t "$OWN_MARK_CASE"
lab_note "the same case on the planner as it stood before the repair (its store, carried): the step below fails, one test"
lab_step own-mark-case-before-the-repair - packages/web env LAB_OLD_DIR=before-the-own-mark bash ../../.audit-lab/with-old.sh "$NAMED" -t "$OWN_MARK_CASE"
lab_note "the line a removal given up is told by, not raised: the step below fails, the three cases that say the person is told (in the room to a put-back's mark, in the room to a change since, and out of the room)"
lab_step removal-given-up-not-told a-removal-given-up-is-not-told packages/web npx vitest run --reporter=verbose "$NAMED" -t "$TOLD"
lab_note "the same three cases on the planner as it stood before the line (its store, carried): the step below fails, three tests"
lab_step told-cases-before-the-line - packages/web env LAB_OLD_DIR=before-the-line bash ../../.audit-lab/with-old.sh "$NAMED" -t "$TOLD"
lab_note "this round's three cases on the planner as it stood before this round (its store and its history, carried): the step below fails, three tests"
lab_step this-round-before-it - packages/web env LAB_OLD_DIR=before-this-round bash ../../.audit-lab/with-old.sh "$NAMED" -t "$THIS_ROUND"
lab_note "the three cases of the round before on the planner as it stood before that (its store, rules of unheard saves and live client, carried): the step below fails, three tests"
lab_step previous-round-before-it - packages/web env LAB_OLD_DIR=before-the-landing-rule bash ../../.audit-lab/with-old.sh "$NAMED" -t "$PREVIOUS_ROUND"
lab_note "earlier cases on the heads before them: both steps below fail (the kept table on four cases; the removals on the two where the table was put back)"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/live-client.ts"
lab_step kept-cases-on-the-head-before - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$KEPT"
lab_step removal-cases-on-the-head-before-them - packages/web bash ../../.audit-lab/with-old.sh "$NAMED" -t "$REMOVED"
