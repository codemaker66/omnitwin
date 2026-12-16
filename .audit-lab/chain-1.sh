#!/usr/bin/env bash
# A Diary write says what the person saw, the web half: chain 1. The drawer, the board and the client with the suites
# beside them, the generated sessions of the drawer's own form rules and the generated sequences of the note in one
# open drawer, the web tests that walk the source tree, the web typecheck (the browser cases' own included), each rule
# in the drawer, the board and the client taken out alone, each fault of the note found by the generated sequences by
# themselves, each new case on the head before this round's files, and two cases on the default branch's files.
set -u
. .audit-lab/lib.sh
BASE=27c17a0b291e02cb71f9b199e312bbb680500f93
ROUND=7abcb0e24dbb2df6cfb12c2ac786e3096ff2852c
DRAWER=src/pages/diary/components/__tests__/BookingDrawer.test.tsx
BOARD=src/pages/diary/__tests__/DiaryBoardPage.test.tsx
FORM=src/pages/diary/lib/__tests__/drawer-form-seen.test.ts
SESSIONS=src/pages/diary/lib/__tests__/drawer-form-sessions.test.ts
NOTES=src/pages/diary/lib/__tests__/drawer-note-sessions.test.ts
UNDO=src/pages/diary/lib/__tests__/undo-stack.test.ts
COPY=src/pages/diary/__tests__/board-copy.test.ts
CLIENT=src/api/__tests__/diary-as-seen.test.ts
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')

lab_note "the change: every step exits 0 (web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files)"
lab_step own-and-beside - packages/web npx vitest run --reporter=verbose "$DRAWER" "$BOARD" src/pages/diary/__tests__/DiaryBoardPage.render.test.tsx "$FORM" "$SESSIONS" "$NOTES" src/pages/diary/lib/__tests__/drawer-form.test.ts "$CLIENT" src/api/__tests__/diary-transition.test.ts src/pages/diary/lib/__tests__/diary-command-channel.test.ts "$UNDO" "$COPY" src/pages/diary/__tests__/diary-readability.test.ts src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx src/pages/diary/lib/__tests__/board-drag.test.ts src/pages/diary/hooks/__tests__/useBoardDrag.test.tsx
lab_step own-again-in-another-order - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=20261216 "$DRAWER" "$BOARD" "$NOTES"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck

lab_note "each fault must fail the case named for it"
lab_step fault-drawer-save-without-seen drawer-saves-without-what-was-seen packages/web npx vitest run --reporter=verbose "$DRAWER" -t "saves an edit to it"
lab_step fault-note-saved-without-a-choice note-saved-over-without-a-choice packages/web npx vitest run --reporter=verbose "$DRAWER" -t "holds a note saved over a colleague"
lab_step fault-choice-hides-the-other choosing-a-note-hides-the-other packages/web npx vitest run --reporter=verbose "$DRAWER" -t "holds a note saved over a colleague"
lab_step fault-press-drops-written-line a-press-drops-the-written-line packages/web npx vitest run --reporter=verbose "$DRAWER" -t "loses no line written in the note box"
lab_step fault-hidden-detail-not-said a-hidden-detail-not-said packages/web npx vitest run --reporter=verbose "$DRAWER" -t "says each detail written in a question"
lab_step fault-hidden-option-not-said a-hidden-detail-not-said packages/web npx vitest run --reporter=verbose "$DRAWER" -t "sends no option the form no longer shows"
lab_step fault-suggested-option-saved-elsewhere suggested-option-said-saved-elsewhere packages/web npx vitest run --reporter=verbose "$FORM" -t "never says an option the board only suggested"
lab_step fault-writing-not-kept-as-mine writing-not-kept-as-mine packages/web npx vitest run --reporter=verbose "$DRAWER" -t "waits for one of the three to be pressed"
lab_step fault-note-choice-kept note-choice-kept-across-refusals packages/web npx vitest run --reporter=verbose "$DRAWER" -t "refused twice running"
lab_step fault-form-from-save-press form-taken-from-when-save-was-pressed packages/web npx vitest run --reporter=verbose "$DRAWER" -t "while the save was on its way"
lab_step fault-board-not-told board-not-told-of-the-change packages/web npx vitest run --reporter=verbose "$DRAWER" -t "while the save was on its way"
lab_step fault-keep-both-drops-mine keep-both-drops-what-was-added packages/web npx vitest run --reporter=verbose "$FORM" -t "puts what the person added"
lab_step fault-untouched-keeps-old-copy untouched-field-keeps-the-old-copy packages/web npx vitest run --reporter=verbose "$DRAWER" -t "saved value of every field left alone"
lab_step fault-untouched-keeps-old-copy-sessions untouched-field-keeps-the-old-copy packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_step fault-never-shown-beside change-elsewhere-never-shown-beside packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_step fault-hidden-option-sent a-hidden-option-sent packages/web npx vitest run --reporter=verbose "$DRAWER" -t "sends no option the form no longer shows"
lab_step fault-hidden-option-sent-sessions a-hidden-option-sent packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_step fault-shown-beside-always shown-beside-said-always packages/web npx vitest run --reporter=verbose "$DRAWER" -t "sends no option the form no longer shows"
lab_step fault-note-with-spaces-sent a-note-with-spaces-sent packages/web npx vitest run --reporter=verbose "$FORM" -t "though it is stored with spaces"
lab_step fault-time-with-seconds-sent time-with-seconds-sent packages/web npx vitest run --reporter=verbose "$FORM" -t "though it is stored with seconds"
lab_step fault-step-without-standing step-sent-without-its-standing packages/web npx vitest run --reporter=verbose "$DRAWER" -t "releases a 1st option with a reason"
lab_step fault-refused-step-old-copy refused-step-keeps-the-old-copy packages/web npx vitest run --reporter=verbose "$DRAWER" -t "shows it as it now stands"
lab_step fault-promotion-sends-all promotion-sends-details-left-as-shown packages/web npx vitest run --reporter=verbose "$DRAWER" -t "brings the question up to date"
lab_step fault-question-not-updated question-not-brought-up-to-date packages/web npx vitest run --reporter=verbose "$DRAWER" -t "brings the question up to date"
lab_step fault-carried-words-thrown-away carried-words-thrown-away packages/web npx vitest run --reporter=verbose "$DRAWER" -t "carries what the person wrote"
lab_step fault-undo-from-before undo-says-the-place-before-the-move packages/web npx vitest run --reporter=verbose "$BOARD" -t "never lets Undo move a booking"
lab_step fault-refusal-said-as-failure move-refusal-said-as-a-failure packages/web npx vitest run --reporter=verbose "$BOARD" -t "never lets Undo move a booking"
lab_step fault-own-move-as-someone-elses own-move-said-as-someone-elses packages/web npx vitest run --reporter=verbose "$BOARD" -t "refused while the board's own first was still out"
lab_step fault-board-not-read-again board-not-read-again packages/web npx vitest run --reporter=verbose "$BOARD" -t "holds around it where it now stands"
lab_step fault-ladder-from-opened-copy ladder-from-the-opened-copy packages/web npx vitest run --reporter=verbose "$BOARD" -t "holds around it where it now stands"
lab_step fault-outdated-undo-kept outdated-undo-kept packages/web npx vitest run --reporter=verbose "$UNDO" -t "outdated by a save from the drawer"
lab_step fault-untitled-named-blank untitled-booking-named-blank packages/web npx vitest run --reporter=verbose "$COPY" -t "as this booking when it has none"
lab_step fault-older-api-not-resent older-api-refusal-not-sent-again packages/web npx vitest run --reporter=verbose "$CLIENT" -t "does not know the word"
lab_step fault-resent-with-the-word resent-with-the-word-still-in-it packages/web npx vitest run --reporter=verbose "$CLIENT" -t "as it used to be when"
lab_step fault-replay-not-read replayed-refusal-not-read-again packages/web npx vitest run --reporter=verbose "$CLIENT" -t "carries only its code"

lab_note "each new rule taken out alone must fail the case named for it"
lab_step fault-refusal-hidden-no-step-left refusal-hidden-once-no-step-is-left packages/web npx vitest run --reporter=verbose "$DRAWER" -t "a step refused over a booking ended elsewhere"
lab_step fault-ending-reason-not-said ending-reason-not-said packages/web npx vitest run --reporter=verbose "$DRAWER" -t "the reason typed for it"
lab_step fault-step-refusal-not-focused step-refusal-not-focused packages/web npx vitest run --reporter=verbose "$DRAWER" -t "a step refused over a booking ended elsewhere"
lab_step fault-note-wait-said-nowhere note-wait-said-nowhere packages/web npx vitest run --reporter=verbose "$DRAWER" -t "waits for one of the three to be pressed"
lab_step fault-note-group-named-as-the-box note-group-named-as-the-note-box packages/web npx vitest run --reporter=verbose "$DRAWER" -t "waits for one of the three to be pressed"
lab_step fault-extension-says-no-standing extension-says-no-standing packages/web npx vitest run --reporter=verbose "$DRAWER" -t "offers a week more beside Confirm it"
lab_step fault-hold-detail-save-no-standing hold-detail-save-says-no-standing packages/web npx vitest run --reporter=verbose "$DRAWER" -t "saves a hold's next action saying it saw a hold"
lab_step fault-hold-detail-save-no-standing-sessions hold-detail-save-says-no-standing packages/web npx vitest run --reporter=verbose "$SESSIONS"
lab_step fault-drawer-step-without-its-event drawer-step-standing-without-its-event packages/web npx vitest run --reporter=verbose "$DRAWER" -t "releases a 1st option with a reason"
lab_step fault-move-judged-where-dropped move-judged-where-it-was-dropped packages/web npx vitest run --reporter=verbose "$BOARD" -t "when it was lifted"
lab_step fault-saved-booking-not-held saved-booking-not-held packages/web npx vitest run --reporter=verbose "$BOARD" -t "holds a booking saved from the drawer until"
lab_step fault-board-moves-cleared-on-every-read board-moves-cleared-on-every-read packages/web npx vitest run --reporter=verbose "$BOARD" -t "holds the board's own move over a read"
lab_step fault-held-write-let-go-on-a-read-from-before held-write-let-go-on-a-read-from-before packages/web npx vitest run --reporter=verbose "$BOARD" -t "when the read after the save fails"
lab_step fault-held-writes-never-let-go held-writes-never-let-go packages/web npx vitest run --reporter=verbose "$BOARD" -t "holds a booking saved from the drawer until"

lab_note "each repair of this round taken out alone must fail the case named for it, at that case's own expectation"
lab_step fault-beside-withdrawn-in-the-form a-difference-shown-beside-withdrawn-by-a-refusal packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps both notes, the wait for a choice and a value saved elsewhere"
lab_step fault-beside-withdrawn-in-the-question a-difference-shown-beside-withdrawn-by-a-refusal packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps a detail saved elsewhere beside the question's own"
lab_step fault-held-write-let-go-on-another-range held-write-let-go-on-another-range packages/web npx vitest run --reporter=verbose "$BOARD" -t "through a visit to another week"
lab_step fault-held-write-stands-on-every-range held-write-stands-on-every-range packages/web npx vitest run --reporter=verbose "$BOARD" -t "shows another week's own read"
lab_step fault-save-left-under-an-earlier-move a-save-left-under-an-earlier-move packages/web npx vitest run --reporter=verbose "$BOARD" -t "over the board's own earlier move"
lab_step fault-move-on-its-way-dropped-under-a-save a-move-on-its-way-dropped-under-a-save packages/web npx vitest run --reporter=verbose "$BOARD" -t "still on its way over a save from the drawer"
lab_step fault-two-notes-dropped-once-theirs-is-kept two-notes-dropped-once-theirs-is-kept packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps both after Keep theirs put theirs in the box"
lab_step fault-note-changed-again-merged-from-first-theirs a-note-changed-again-merged-from-the-first-theirs packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps both from the note the person's own began as"
lab_step fault-choice-over-the-same-two-asked-again a-choice-over-the-same-two-asked-again packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps a choice made over the same two"
lab_step fault-mine-replaced-by-the-merged-text mine-replaced-by-the-merged-text packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps the person's own as Mine after Keep both"
lab_step fault-no-choice-with-theirs-in-the-box no-choice-with-theirs-in-the-box packages/web npx vitest run --reporter=verbose "$DRAWER" -t "asks again after Keep theirs when theirs has changed"
lab_step fault-began-counted-as-known began-counted-as-known packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps a line written after Keep theirs that the note began with"
lab_step fault-deletion-conflict-not-shown deletion-conflict-not-shown packages/web npx vitest run --reporter=verbose "$DRAWER" -t "shows both versions when a colleague only took a line out"

lab_note "no step lands over the two notes, the side lists open the board's copy, and the way back for an older API is counted: each taken out alone must fail the case named for it"
lab_step fault-confirm-lands-over-the-notes a-step-lands-over-the-two-notes packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps Confirm from landing"
lab_step fault-extend-lands-over-the-notes a-step-lands-over-the-two-notes packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps Extend from landing"
lab_step fault-provisional-starts-over-the-notes a-step-lands-over-the-two-notes packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps the step to provisional from starting"
lab_step fault-ending-starts-over-the-notes a-step-lands-over-the-two-notes packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps an ending from starting"
lab_step fault-ending-asked-before-lands a-question-lands-over-the-two-notes packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps an ending asked before"
lab_step fault-provisional-asked-before-lands a-question-lands-over-the-two-notes packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps a step to provisional asked before"
lab_step fault-side-list-opens-the-read-copy side-list-opens-the-read-copy packages/web npx vitest run --reporter=verbose "$BOARD" -t "opens a listed hold as the board holds it"
lab_step fault-older-api-way-back-not-counted older-api-way-back-not-counted packages/web npx vitest run --reporter=verbose "$CLIENT" -t "as it used to be when"

lab_note "each fault of the note, found by the generated sequences by themselves (the kept sequences left out), at a promise's own expectation"
for fault in two-notes-dropped-once-theirs-is-kept a-note-changed-again-merged-from-the-first-theirs mine-replaced-by-the-merged-text \
  no-choice-with-theirs-in-the-box a-choice-over-the-same-two-asked-again note-choice-kept-across-refusals writing-not-kept-as-mine \
  a-press-drops-the-written-line note-save-never-waits began-counted-as-known theirs-left-stale contested-note-not-shown \
  newer-theirs-not-shown keep-theirs-pressed-as-mine box-replaced-by-mine-under-a-choice deletion-conflict-not-shown; do
  lab_step "fault-generated-$fault" "$fault" packages/web npx vitest run --reporter=verbose "$NOTES" -t "over thousands of generated sequences"
done

lab_note "the head before this round (${ROUND:0:9}), its drawer and board: each new case must fail, at its own expectation"
lab_old "$ROUND" packages/web/src/pages/diary/components/BookingDrawer.tsx
lab_step round-confirm-lands - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps Confirm from landing"
lab_old "$ROUND" packages/web/src/pages/diary/components/BookingDrawer.tsx
lab_step round-extend-lands - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps Extend from landing"
lab_old "$ROUND" packages/web/src/pages/diary/components/BookingDrawer.tsx
lab_step round-provisional-starts - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps the step to provisional from starting"
lab_old "$ROUND" packages/web/src/pages/diary/components/BookingDrawer.tsx
lab_step round-ending-starts - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps an ending from starting"
lab_old "$ROUND" packages/web/src/pages/diary/components/BookingDrawer.tsx
lab_step round-ending-asked-before - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps an ending asked before"
lab_old "$ROUND" packages/web/src/pages/diary/components/BookingDrawer.tsx
lab_step round-provisional-asked-before - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps a step to provisional asked before"
lab_old "$ROUND" packages/web/src/pages/diary/DiaryBoardPage.tsx
lab_step round-side-list-read-copy - packages/web npx vitest run --reporter=verbose "$BOARD" -t "opens a listed hold as the board holds it"
lab_old "$ROUND" packages/web/src/api/diary.ts
lab_step round-older-api-way-back-counted - packages/web npx vitest run --reporter=verbose "$CLIENT" -t "as it used to be when"

lab_note "the default branch's drawer and board: each step must fail"
lab_old "$BASE" packages/web/src/pages/diary/components/BookingDrawer.tsx
lab_step old-drawer-note-over-a-newer-note - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "holds a note saved over a colleague"
lab_old "$BASE" packages/web/src/pages/diary/DiaryBoardPage.tsx
lab_step old-board-undo-over-a-later-move - packages/web npx vitest run --reporter=verbose "$BOARD" -t "never lets Undo move a booking"
