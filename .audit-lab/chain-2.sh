#!/usr/bin/env bash
# A Diary write says what the person saw, the web half: chain 2. The shared types: their suites, typecheck and own lint command
# whole, each part of the shared rule taken out alone, and the new cases on the branch's head before this work. The
# web package's own lint command whole, and the new web cases on that head. The repository's tooling tests. Then the
# repository's own browser cases of the Diary, the Day Board, the living timetable and the enquiry pages, as its CI
# shards run them; the extended Diary case on that head, and with the note group's focus planted away.
set -u
. .audit-lab/lib.sh
BEFORE=62105a72837b40f9cab16f6cd829676f76cee239
SEEN=src/__tests__/booking-seen.test.ts
TYPES=packages/types/src/booking.ts
DRAWER=src/pages/diary/components/__tests__/BookingDrawer.test.tsx
BOARD=src/pages/diary/__tests__/DiaryBoardPage.test.tsx
FORM=src/pages/diary/lib/__tests__/drawer-form-seen.test.ts
W=packages/web/src/pages/diary

lab_note "the change: every step exits 0"
lab_step types-tests - packages/types npx vitest run --reporter=verbose
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-lint-whole - . pnpm --filter @omnitwin/types lint
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

lab_note "each part of the shared rule taken out alone must fail the case named for it"
lab_step fault-what-is-set-refused what-is-being-set-not-accepted packages/types npx vitest run --reporter=verbose "$SEEN" -t "holds what was seen, or what is being set"
lab_step fault-instants-as-text instants-compared-as-text packages/types npx vitest run --reporter=verbose "$SEEN" -t "by the moment it names"
lab_step fault-seen-not-matched seen-fields-not-matched-to-the-change packages/types npx vitest run --reporter=verbose "$SEEN" -t "any other set of fields"
lab_step fault-standing-not-required step-standing-not-required packages/types npx vitest run --reporter=verbose "$SEEN" -t "only part of its standing"
lab_step fault-change-may-not-say-its-standing a-change-may-not-say-its-standing packages/types npx vitest run --reporter=verbose "$SEEN" -t "takes what a change assumed"
lab_step fault-change-may-say-any-field a-change-may-say-any-field-it-assumed packages/types npx vitest run --reporter=verbose "$SEEN" -t "any other set of fields"
lab_step fault-step-standing-taken-without-its-event a-step-standing-taken-without-its-event packages/types npx vitest run --reporter=verbose "$SEEN" -t "takes a step's event with its standing"
lab_step fault-step-standing-without-its-event a-step-standing-without-its-event packages/types npx vitest run --reporter=verbose "$SEEN" -t "takes a step's event with its standing"
lab_step fault-change-field-not-seen a-change-field-left-out-of-what-is-seen packages/types npx vitest run --reporter=verbose "$SEEN" -t "names each field of a change"

lab_note "the branch's head before this work (${BEFORE:0:9}), the shared rule: the first two must fail; the last two pass there, guarding what that rule already did"
lab_old "$BEFORE" "$TYPES"
lab_step before-change-says-its-standing - packages/types npx vitest run --reporter=verbose "$SEEN" -t "takes what a change assumed"
lab_old "$BEFORE" "$TYPES"
lab_step before-step-says-its-event - packages/types npx vitest run --reporter=verbose "$SEEN" -t "takes a step's event with its standing"
lab_old "$BEFORE" "$TYPES"
lab_step before-every-field-has-a-word - packages/types npx vitest run --reporter=verbose "$SEEN" -t "names each field of a change"
lab_old "$BEFORE" "$TYPES"
lab_step before-no-other-field-assumed - packages/types npx vitest run --reporter=verbose "$SEEN" -t "any other set of fields"

lab_note "the branch's head before this work, the web: each step must fail, at the case's own expectation"
lab_old "$BEFORE" "$W/components/BookingDrawer.tsx"
lab_step before-provisional-over-a-lost - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "says a step to provisional refused over a booking marked lost"
lab_old "$BEFORE" "$W/components/BookingDrawer.tsx"
lab_step before-release-over-a-lost - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "says a release refused over a booking marked lost"
lab_old "$BEFORE" "$W/components/BookingDrawer.tsx"
lab_step before-confirm-over-a-released - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "says Confirm refused over a booking released"
lab_old "$BEFORE" "$W/components/BookingDrawer.tsx" "$W/board-copy.ts"
lab_step before-note-wait-said - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "waits for one of the three to be pressed"
lab_old "$BEFORE" "$W/components/BookingDrawer.tsx"
lab_step before-extension-standing - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "offers a week more beside Confirm it"
lab_old "$BEFORE" "$W/components/BookingDrawer.tsx" "$W/lib/drawer-form.ts"
lab_step before-hold-detail-save - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "saves a hold's next action saying it saw a hold"
lab_old "$BEFORE" "$W/lib/drawer-form.ts"
lab_step before-step-standing-event - packages/web npx vitest run --reporter=verbose "$FORM" -t "gives a step its standing, room, event and hours"
lab_old "$BEFORE" "$W/DiaryBoardPage.tsx" "$W/lib/board-drag.ts"
lab_step before-move-from-the-lift - packages/web npx vitest run --reporter=verbose "$BOARD" -t "when it was lifted"
lab_old "$BEFORE" "$W/lib/board-drag.ts"
lab_step before-lift-carried - packages/web npx vitest run --reporter=verbose src/pages/diary/lib/__tests__/board-drag.test.ts -t "carries where the block stood"
lab_old "$BEFORE" "$W/DiaryBoardPage.tsx"
lab_step before-own-move-held - packages/web npx vitest run --reporter=verbose "$BOARD" -t "holds the board's own move over a read"
lab_old "$BEFORE" "$W/DiaryBoardPage.tsx"
lab_step before-saved-booking-held - packages/web npx vitest run --reporter=verbose "$BOARD" -t "holds a booking saved from the drawer until"
lab_old "$BEFORE" "$W/DiaryBoardPage.tsx"
lab_step before-saved-booking-kept-on-failure - packages/web npx vitest run --reporter=verbose "$BOARD" -t "when the read after the save fails"
lab_old "$BEFORE" "$W/components/BookingDrawer.tsx" "$W/lib/drawer-form.ts"
lab_step before-question-beside-through-a-refusal - packages/web npx vitest run --reporter=verbose "$DRAWER" -t "keeps a detail saved elsewhere beside the question's own"
lab_old "$BEFORE" "$W/DiaryBoardPage.tsx"
lab_step before-move-kept-through-another-week - packages/web npx vitest run --reporter=verbose "$BOARD" -t "through a visit to another week"
lab_old "$BEFORE" "$W/DiaryBoardPage.tsx"
lab_step before-save-over-an-earlier-move - packages/web npx vitest run --reporter=verbose "$BOARD" -t "over the board's own earlier move"

lab_note "the repository's own browser cases: every step exits 0"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/diary-timetable.spec.ts e2e/day-board.spec.ts e2e/living-timetable-slot.spec.ts e2e/living-timetable-offline-steps.spec.ts e2e/enquiries-diary-answer.spec.ts e2e/enquiries-hand-offs.spec.ts
told specs
lab_note "the extended Diary case on the head before this work: it must fail, at the two notes' group or the step's refusal"
lab_old "$BEFORE" "$W/components/BookingDrawer.tsx" "$W/board-copy.ts" "$W/diary-board.css" "$W/lib/drawer-form.ts" "$W/DiaryBoardPage.tsx" "$W/lib/board-drag.ts" "$W/lib/undo-stack.ts"
lab_step browser-before - . bash .audit-lab/browser-run.sh before e2e/diary-timetable.spec.ts -g "books where it is clicked"
told before
lab_note "the same case with the note group's focus shown only from the keyboard: it must fail on the group's outline"
lab_step browser-focus-fault note-group-focus-shown-only-from-the-keyboard . bash .audit-lab/browser-run.sh focus-fault e2e/diary-timetable.spec.ts -g "books where it is clicked"
told focus-fault
