#!/usr/bin/env bash
# The When ribbon, the booking a marker move names: chain 3, the new web cases on the code before.
set -u
. .audit-lab/lib.sh

# ---------------------------------------------------------------------------
# New and changed cases on the code before: each step exits 1, failing on the line named.
# ---------------------------------------------------------------------------
# Fails: the move names no booking; toEqual on the request body (booking missing).
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-doors-move-names-its-booking - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "naming the booking it was planned on"
# Fails: the first request's booking is undefined.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-move-names-the-bar-booking - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "names the booking as the bar shows it"
# Fails: the alert is the full sentence (a read after no answer), not the short one.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-booking-moved-in-the-diary - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "before this planner has read it"
# Fails: nothing is sent (the Clear-down is kept); sentChanges is empty.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-clear-down-left-behind - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "left behind when the booking was shortened"
# Fails: nothing is sent (the Clear-down left behind is kept), so moveMock is not called once.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-held-by-an-unseen-booking - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the server finds held by a booking"
# Fails: nothing is sent; sentChanges is empty.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-other-room-booking-holds-nothing - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "in another room at that hour does not hold"
# Fails: nothing is sent; sentChanges is empty.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-roomless-clear-down-weeks-away - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "left on the old day"
# Fails: one of the two phases is sent; moveMock was called.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-two-phases-to-make - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "none of the three phases"
# Fails: the notice is the full sentence, expected none.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-colleague-saved-over-it - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "over which a colleague saves"
# Fails: after the first failed read the notice is the short sentence, expected none.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-reads-fail-three-times - packages/web timeout -k 15 300 npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "its reads fail three times"
# Fails: after the first failed read the notice is the short sentence, expected none.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-question-dropped-by-a-booking-move - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "open question is dropped without a word"
# Fails: after the save's failed read the alert is the short sentence, expected none.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-touch-after-a-dropped-question - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a marker touch whose read fails says nothing"
# Fails, both variants: answered, the bar shows the other room's booking ("Booking b2, 18:30"); with the answer lost, the
# move is told as not recorded and the waitFor for "Moved to" times out.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-two-rooms-same-hours - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the first moved a quarter hour later"
# Fails: the alert says the Diary could not record the change, expected none.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-moved-booking-released - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "moved with no answer and then released"
# Fails: the bar reads 18:30, expected "Booking b1, 18:45".
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-refused-second-move - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a second move refused before the calendar"
# Fails: Undo is still there after the colleague's move.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-undo-after-a-colleague-move - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "Undo and its notice go"
# Fails: Undo sends 18:30 to 23:30 (two moves back), expected 18:45 to 23:45.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-two-quick-moves - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "Undo goes one move back"
# Fails: with the question open, eight arrows reach the window unclaimed.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-bar-arrows-claimed - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the bar claims Left and Right"
# Fails: the field is disabled while the move is out (expected disabled false).
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-time-field-focus - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the time field keeps the focus"
# Fails: the field is disabled while the phases are read (expected disabled false).
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-time-field-read-only - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the typed time still takes every key"
# Fails, both variants: a second read of the phases holds the lock, so Doors is not saved ("Phases saved." never shows,
# or Undo stays disabled).
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-marker-after-own-move - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "taken after the bar"
# Fails: the phases are read a second time while the bar is held (getPhaseGraph called twice, expected once).
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-reread-waits-for-the-bar - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "while the bar is in the pointer"
# Fails: the release says nothing; the alert is empty.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-marker-release-meets-the-lock - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a marker let go while another write holds the lock"
# Fails: the drop goes back without a word; the waitFor for the not-recorded sentence times out.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-bar-drop-meets-the-lock - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "still settling when another write takes the lock"
# Fails: the spoken line is still "Proposed 18:45 - 23:45. Enter commits, Escape cancels." after the change.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-spoken-line-after-a-change - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "as the spoken line"
# Fails: the bar's transform is not reset when the booking changes while it settles.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-settling-bar-stopped - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "while the dropped bar settles"
# Fails: no Undo is offered beside the warning; the waitFor for "Undo" times out.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-landed-warning - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "lands inside a turnaround guideline"
# Fails: "Confirm this time" is enabled while the move is untold (expected disabled).
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-confirm-waits - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "waits while the bar"
# Fails: the sentence names 18:30 - 23:30, expected "Confirmed 19:30 - 00:30.".
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-confirmed-sentence - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "confirming right after"
# Fails: buildRibbonDay ignores the booking to keep; the kept day's booking is the Saloon's.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-model-keeps-the-booking - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-model.test.ts -t "keeps the booking on the bar"
# Fails, six cases: the request names no booking; phaseInputsFor has no room; a plan it cannot send whole is sent;
# ribbonMoveUnwritten does not exist; the booking-moved refusal is read as changed; the other-booking refusal is read as
# changed. Every other case passes.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-phases-module - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-phases.test.ts
# Fails, five of the six cases of "a phase left behind by its booking": the left-behind Clear-down, the one beside the
# event's booking in another room, and the roomless one weeks away plan no write; the Setup case plans a second Setup
# (the old inputs read every phase in a room as another room's); the plan with two phases to make is sent. The case
# "is that booking's when another live booking of the event in the same room holds it" passes (nothing was written
# before either); its fault is below.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-plan-left-behind - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts -t "a phase left behind by its booking"

# ---------------------------------------------------------------------------
# Cases that pass on the code before as well (the rule existed, or the hook did not change): each has its fault below.
#   "another booking of the event in this room holds" (fault other-bookings-of-the-event-not-consulted)
#   "when another live booking of the event in the same room holds it" (fault phase-another-booking-holds-written)
#   "on an event that is gone" (fault gone-event-keeps-the-save-question-open)
#   "numbers every read as it sets out" (fault read-ahead-takes-no-number-of-its-own)
# ---------------------------------------------------------------------------

# Fails: a Setup is made on the second day, so moveMock was called, expected not called.
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
lab_step old-second-day-doors - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the second day.s Doors"

# This round's planted faults (first half): each step exits 1, the named case failing.
# Fails: the case "names the booking as the bar shows it".
lab_step fault-marker-span marker-move-names-the-calendar-span-not-the-bar packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "names the booking as the bar shows it"
# Fails: the case "after a refusal because the booking moved".
lab_step fault-moved-refusal-no-read booking-moved-refusal-reads-no-calendar packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "after a refusal because the booking moved"
# Fails: the case "a move over only a phase this booking does not show".
lab_step fault-other-room-written phase-in-another-room-written packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a move over only a phase this booking does not show"
# Fails: the case "two bookings of one event".
lab_step fault-first-booking calendar-read-takes-the-first-booking packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "two bookings of one event"
# Fails: the case "the bar claims Left and Right".
lab_step fault-keys-after-lock bar-lets-arrows-pass-while-held-up packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the bar claims Left and Right"
# Fails: the case "the time field keeps the focus".
lab_step fault-field-disabled time-field-disabled-while-a-write-is-out packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the time field keeps the focus"
# Fails: the case "in the pointer.s hand".
lab_step fault-reread-under-hand phases-reread-while-the-bar-is-held packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "in the pointer.s hand"
# Fails: the case "names the time the Diary.s answer holds" (the sentence names the calendar's 18:30 - 23:30).
lab_step fault-confirmed-span confirmed-sentence-names-the-calendar-span packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "names the time the Diary.s answer holds"
# Fails: the case "room the event no longer holds|no live booking left".
lab_step fault-released-room-kept-plan keyed-phase-in-a-released-room-stays-kept packages/web timeout -k 15 900 npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts -t "room the event no longer holds|no live booking left"
# Fails: the case "an arrival left in a room where the event no longer has a live booking".
lab_step fault-released-room-kept keyed-phase-in-a-released-room-stays-kept packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "an arrival left in a room where the event no longer has a live booking"
# Fails: the case "room the event no longer holds|no live booking left".
lab_step fault-own-room-kept changes-keep-their-own-room packages/web timeout -k 15 900 npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts -t "room the event no longer holds|no live booking left"
# Fails: the case "a ribbon control that goes away holding the focus".
lab_step fault-bar-home-keys bar-lets-home-and-page-keys-pass packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a ribbon control that goes away holding the focus"
# Fails: the case "a ribbon control that goes away holding the focus".
lab_step fault-marker-home-keys marker-lets-home-and-page-keys-pass packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a ribbon control that goes away holding the focus"
# Fails: the case "a ribbon control that goes away holding the focus".
lab_step fault-focus-not-handed focus-not-handed-to-the-bar packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a ribbon control that goes away holding the focus"
# Fails: the case "a ribbon control that goes away holding the focus".
lab_step fault-focus-after-mouse focus-taken-after-a-mouse-press packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a ribbon control that goes away holding the focus"
# Fails: the case "an Enter in the time field while a write is out is kept".
lab_step fault-enter-dropped typed-enter-dropped-while-work-is-out packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "an Enter in the time field while a write is out is kept"

# ---------------------------------------------------------------------------------------------------------------
# The cases new with: what a save stores that nobody moved; a sentence that goes when it is no longer so; the
# short sentence where the long one is not known; a refusal because the booking moved; Undo of a time confirmed
# since; a kept Enter when the reads land together; a mouse release never heard. On the code before (a public
# commit holding the branch's sources as they were): each step exits 1 on the line named.
# ---------------------------------------------------------------------------------------------------------------
SOURCES="packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts"
CASES=src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx
LAST=345099833e554e2a284a0990727f7a8902bf735b

# 2 failed, both at expect(noticeText()).toBe("Phases saved, with Doors at 19:30."): received "Phases saved.".
lab_old $LAST $SOURCES
lab_step last-before-live-stamps-doors - packages/web npx vitest run $CASES -t "stores the arrival from Doors as drawn"
# At expect(noticeText()).toBeNull(): received "Confirmed 18:30 – 23:30.".
lab_old $LAST $SOURCES
lab_step last-before-confirmed-after-a-move - packages/web npx vitest run $CASES -t "goes once a colleague moves the confirmed booking elsewhere"
# At expect(noticeText()).toBeNull(): received "Confirmed 18:30 – 23:30." beside the other option.
lab_old $LAST $SOURCES
lab_step last-before-confirmed-beside-the-other - packages/web npx vitest run $CASES -t "goes once the confirmed booking is called off"
# At expect(noticeText()).toBeNull(): received "The Diary could not confirm that. The time stays provisional.".
lab_old $LAST $SOURCES
lab_step last-before-provisional-after-confirm - packages/web npx vitest run $CASES -t "stays provisional. goes once a colleague confirms"
# At expect(screen.queryByText("Undo")).toBeNull(): Undo stands beside the other option.
lab_old $LAST $SOURCES
lab_step last-before-moved-beside-the-other - packages/web npx vitest run $CASES -t "are not said beside the event.s other option"
# At the last expect(alertText()).toBeNull(): received the long sentence after the colleague's move.
lab_old $LAST $SOURCES
lab_step last-before-previous-time-after-a-move - packages/web npx vitest run $CASES -t "keeps its previous time. goes once a colleague moves"
# At the waitFor for "The Diary could not record that change.": no alert (the drop went back without a word).
lab_old $LAST $SOURCES
lab_step last-before-held-drop - packages/web npx vitest run $CASES -t "a bar dropped while it is held for the wider search"
# At the waitFor for the short sentence: received the long one.
lab_old $LAST $SOURCES
lab_step last-before-called-off-move - packages/web npx vitest run $CASES -t "a move of an option called off a moment before"
# At the waitFor for the short sentence: received the long one.
lab_old $LAST $SOURCES
lab_step last-before-refused-after-a-read - packages/web npx vitest run $CASES -t "refused after a calendar read has landed since it went out"
# At expect(moveBookingMock).toHaveBeenCalledTimes(1): received 2 (the bar sent from the place refused).
lab_old $LAST $SOURCES
lab_step last-before-refusal-holds-the-bar - packages/web npx vitest run $CASES -t "while the bar.s own move is untold, holds the bar"
# At the last expect(legend()).toBe(DEFAULT_LEGEND): the markers stand at "Doors 20:30".
lab_old $LAST $SOURCES
lab_step last-before-put-back-phases - packages/web npx vitest run $CASES -t "a colleague putting it back before the calendar is read"
# At screen.getByTestId("when-ribbon-confirm"): no question (Undo was sent at once).
lab_old $LAST $SOURCES
lab_step last-before-undo-asks - packages/web npx vitest run $CASES -t "Undo of a provisional time a colleague has confirmed since asks first"
# At the last expect: Undo sends 18:45 – 23:45, expected 19:30 – 00:30.
lab_old $LAST $SOURCES
lab_step last-before-kept-enter-render - packages/web npx vitest run $CASES -t "a kept Enter waits for the render in which the booking is the one now standing"
# At expect(moveBookingMock).not.toHaveBeenCalled(): the drag kept from before is sent once its spring settles.
lab_old $LAST $SOURCES
lab_step last-before-bar-unheard-release - packages/web npx vitest run $CASES -t "ends the bar.s drag whose release was never heard"
# At expect(moveMock).not.toHaveBeenCalled(): the release heard afterwards saves the marker.
lab_old $LAST $SOURCES
lab_step last-before-marker-unheard-release - packages/web npx vitest run $CASES -t "puts a marker back unsaved"
# Pass on the code before by design (they guard against naming too much), each caught by a fault in chain 4:
# "where the arrival is saved at Doors says only" and "moving only Clear-down names no marker".
lab_old $LAST $SOURCES
lab_step last-before-saved-arrival - packages/web npx vitest run $CASES -t "where the arrival is saved at Doors says only"
lab_old $LAST $SOURCES
lab_step last-before-clear-down-alone - packages/web npx vitest run $CASES -t "moving only Clear-down names no marker"
