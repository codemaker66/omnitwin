#!/usr/bin/env bash
# The When ribbon, the booking a marker move names: chain 4, one planted fault per rule.
set -u
. .audit-lab/lib.sh

# ---------------------------------------------------------------------------
# One planted fault per rule (web-faults.json), each run against the case named for it: each step exits 1, that case
# failing.
# ---------------------------------------------------------------------------
# Fails: the second request names 18:30 - 23:30, expected 19:30 - 00:30.
# Fails: no calendar read after the refusal; the bar still reads 18:30.
lab_step fault-booking-moved-reads-no-calendar booking-moved-refusal-reads-no-calendar packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "before this planner has read it"
# Fails: the legend keeps the planner's own phases (Doors 19:30, expected 19:15), and the event is read again.
lab_step fault-other-booking-taken-as-refused other-booking-refusal-read-again-not-shown packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the server finds held by a booking"
# Fails: the outcome is "changed", expected "booking-moved".
lab_step fault-booking-moved-taken-as-changed booking-moved-refusal-taken-as-phases-changed packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-phases.test.ts -t "booking moved since the calendar was read"
# Fails: nothing is sent; sentChanges is empty.
lab_step fault-left-behind-phase-kept left-behind-keyed-phase-kept packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "left behind when the booking was shortened"
# Fails: the Clear-down is sent; moveMock was called.
lab_step fault-other-bookings-not-consulted other-bookings-of-the-event-not-consulted packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "another booking of the event in this room holds"
# Fails: nothing is sent; sentChanges is empty.
lab_step fault-other-bookings-in-this-room other-bookings-all-taken-as-in-this-room packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "in another room at that hour does not hold"
# Fails: the Clear-down another booking holds is written ("update breakdown"), expected nothing.
lab_step fault-held-phase-written phase-another-booking-holds-written packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts -t "when another live booking of the event in the same room holds it"
# Fails: the Setup is written too ("update setup" before "update arrival").
lab_step fault-setup-left-behind-written key-less-setup-left-behind-written packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts -t "a Setup left outside the booking"
# Fails: the arrival in the other room is written; moveMock was called.
lab_step fault-other-room-phase-written phase-in-another-room-written packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a move over only a phase this booking does not show"
# Fails: the read that answers says nothing; the waitFor for "Phases saved." times out.
lab_step fault-timed-read-drops-the-question timed-reread-drops-the-save-question packages/web timeout -k 15 300 npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "its reads fail three times"
# Fails: after the first failed read the activity line is gone (no "Refreshing event times").
lab_step fault-failed-read-not-read-again failed-read-not-read-again-while-a-save-is-asked packages/web timeout -k 15 300 npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "its reads fail three times"
# Fails: the notice is the full sentence, expected none.
lab_step fault-neither-told-as-not-saved neither-asked-nor-before-told-as-not-saved packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "over which a colleague saves"
# Fails: no alert (the waitFor for the short sentence times out).
lab_step fault-gone-event-keeps-the-question gone-event-keeps-the-save-question-open packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "on an event that is gone"
# Fails: the alert is the short sentence, expected none.
lab_step fault-booking-change-keeps-the-question booking-change-keeps-the-save-question packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "open question is dropped without a word"
# Fails, both variants: the bar reads "Booking b2, 18:30" after the calendar read.
lab_step fault-first-booking-taken calendar-read-takes-the-first-booking packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the first moved a quarter hour later"
# Fails: the alert says the Diary could not record the change, expected none.
lab_step fault-verdict-ignores-the-booking verdict-ignores-which-booking-moved packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "moved with no answer and then released"
# Fails: Undo sends 18:30 - 23:30, expected 18:45 - 23:45.
lab_step fault-undo-to-the-calendar-span undo-goes-back-to-the-calendar-span packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "Undo goes one move back"
# Fails: the bar reads 18:30, expected "Booking b1, 18:45".
lab_step fault-failed-move-bar-to-the-calendar failed-move-puts-the-bar-on-the-calendar-span packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a second move refused before the calendar"
# Fails: Undo is still there.
lab_step fault-undo-outlives-the-move undo-offer-outlives-a-move-of-its-booking packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "Undo and its notice go"
# Fails: unclaimed arrows reach the window while the question is open.
lab_step fault-bar-lets-arrows-pass bar-lets-arrows-pass-while-held-up packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the bar claims Left and Right"
# Fails: the field is disabled while the move is out.
lab_step fault-time-field-disabled time-field-disabled-while-a-write-is-out packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the time field keeps the focus"
# Fails, the first variant (the answer, then the calendar): Doors is not saved; the waitFor for "Phases saved." times out.
lab_step fault-calendar-landing-reads-again calendar-landing-after-own-move-reads-again packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "taken after the bar"
# Fails, the second variant (the calendar, then the answer): a second read holds the lock; Undo stays disabled.
lab_step fault-owed-read-kept owed-read-kept-after-a-read-that-covers-it packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "taken after the bar"
# Fails: the phases are read a second time while the bar is held.
lab_step fault-reread-while-held phases-reread-while-the-bar-is-held packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "while the bar is in the pointer"
# Fails: the release says nothing; the alert is empty.
lab_step fault-marker-release-silent marker-release-meeting-the-lock-is-silent packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a marker let go while another write holds the lock"
# Fails: the waitFor for the not-recorded sentence times out.
lab_step fault-bar-drop-silent bar-drop-meeting-the-lock-is-silent packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "still settling when another write takes the lock"
# Fails: the spoken line is still the proposal after the change.
lab_step fault-ended-hold-keeps-its-line ended-hold-keeps-its-spoken-line packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "as the spoken line"
# Fails: one phase is sent; moveMock was called.
lab_step fault-two-phases-sends-one two-phases-to-make-sends-one packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "none of the three phases"
# Fails: the bar's transform is not reset, and the old drop is sent once the spring settles.
lab_step fault-settling-bar-not-stopped settling-bar-not-stopped-by-a-booking-change packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "while the dropped bar settles"
# Fails: the notice starts with the warning, not "Moved to 17:45 - 22:45.".
lab_step fault-landed-warning-only landed-warning-without-saying-it-moved packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "lands inside a turnaround guideline"
# Fails: "Confirm this time" is enabled while the move is untold.
lab_step fault-confirm-does-not-wait confirm-does-not-wait-for-an-untold-move packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "waits while the bar"
# Fails: the sentence names 18:30 - 23:30.
# Fails: latestReadNumber is 1 after the read ahead set out, expected 2.
lab_step fault-read-ahead-unnumbered read-ahead-takes-no-number-of-its-own packages/web npx vitest run src/pages/diary/hooks/__tests__/useCalendar.test.ts -t "numbers every read as it sets out"

# Fails: the three cases "Doors when the event.s arrival cannot be written from this booking" (a Setup made or timed)
# and the exhaustive "writes exactly the phases whose span the person moved" (4 failed).
lab_step fault-doors-without-arrival-plan doors-writes-a-setup-though-the-arrival-is-kept packages/web timeout -k 15 900 npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts -t "arrival cannot be written|writes exactly the phases"
# Fails: "the second day.s Doors...": moveMock was called, expected not called.
lab_step fault-doors-without-arrival-component doors-writes-a-setup-though-the-arrival-is-kept packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the second day.s Doors"

# This round's planted faults (second half): each step exits 1, the named case failing.
# Fails: the case "the kept entry is set aside".
lab_step fault-typing-on-kept typing-on-keeps-the-entered-time packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the kept entry is set aside"
# Fails: the case "puts the typed time in its place".
lab_step fault-enter-under-question typed-enter-ignored-under-a-question packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "puts the typed time in its place"
# Fails: the case "question closes when a colleague moves its booking".
lab_step fault-confirm-survives confirm-question-survives-a-booking-change packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "question closes when a colleague moves its booking"
# Fails: the case "a confirmation that gets no answer is told".
lab_step fault-confirm-said-at-once confirmation-failure-said-at-once packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a confirmation that gets no answer is told"
# Fails: the case "a confirmation holds the one lock".
lab_step fault-confirm-no-lock confirmation-outside-the-lock packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a confirmation holds the one lock"
# Fails: the case "after a refusal because the booking moved".
lab_step fault-moved-refusal-once booking-moved-refusal-reads-once packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "after a refusal because the booking moved"
# Fails: the case "taking the bar by hand ends an hour held".
lab_step fault-hand-keeps-hold hand-leaves-the-keyboard-hold packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "taking the bar by hand ends an hour held"
# Fails: the case "a pointer lost without a release", at expect(moveBookingMock).not.toHaveBeenCalled() after three seconds
# (the drag kept from before the lost pointer lands and is sent).
lab_step fault-lost-pointer lost-pointer-keeps-its-drag packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a pointer lost without a release"
# Fails: the case "the timed read of phases not known waits".
lab_step fault-reread-under-keys timed-read-under-a-keyboard-hold packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the timed read of phases not known waits"
# The same fault: the case "while a move.s question is open, the timed read" fails at the first
# expect(getPhaseGraphMock).toHaveBeenCalledTimes(1): received 2.
lab_step fault-reread-under-a-question timed-read-under-a-keyboard-hold packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "while a move.s question is open, the timed read"
# Fails: the case "a colleague puts the booking back".
lab_step fault-answer-owes-nothing answered-move-owes-no-read packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a colleague puts the booking back"
# Fails: the case "a colleague puts the booking back".
lab_step fault-phases-on-key-change phases-judged-only-on-a-changed-key packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a colleague puts the booking back"
# Fails: the case "read before this planner.s own answer" (the colleague's read moves the bar while the move is out, and the
# "Moved to" sentence and its Undo stay beside it).
lab_step fault-read-moves-the-bar-early read-during-own-move-moves-the-bar packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "read before this planner.s own answer"
# Fails: the case "more than a week off".
lab_step fault-narrow-read-gives-away narrow-read-gives-the-bar-away packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "more than a week off"
# Fails: the case "after a refusal because the booking moved", at expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull()
# (the bar takes the move, and the confirmed booking asks first).
lab_step fault-moved-refusal-holds-nothing moved-booking-refusal-holds-nothing packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "after a refusal because the booking moved"
# Fails: the case "after an answered confirmation the booking counts as confirmed".
lab_step fault-confirm-offered-again answered-confirmation-offers-confirm-again packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "after an answered confirmation the booking counts as confirmed"

# ---------------------------------------------------------------------------------------------------------------
# One planted fault per new rule, on the clean code, against the case named: each step exits 1, failing there.
# ---------------------------------------------------------------------------------------------------------------
CASES=src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx
# 2 failed: both variants say "Phases saved.".
lab_step last-fault-save-names-nothing save-names-no-marker-it-stamped packages/web npx vitest run $CASES -t "stores the arrival from Doors as drawn"
# 1 failed: the variant "with its answer lost" says "Phases saved.".
lab_step last-fault-lost-answer-short lost-answer-save-says-the-short-sentence packages/web npx vitest run $CASES -t "stores the arrival from Doors as drawn"
# 1 failed: "Phases saved, with Doors at 19:30." where the arrival was already saved there.
lab_step last-fault-stamps-ignore-stored stamped-markers-ignore-what-is-stored packages/web npx vitest run $CASES -t "where the arrival is saved at Doors says only"
# 1 failed: "Phases saved, with Doors at 22:15 and Live at 23:30." for a Clear-down move.
lab_step last-fault-stamps-any-phase stamps-taken-from-any-phase-written packages/web npx vitest run $CASES -t "moving only Clear-down names no marker"
# 1 failed: "Moved to 18:45 – 23:45." and Undo stand beside the other option.
lab_step last-fault-sentence-outlives-booking a-sentence-outlives-its-booking packages/web npx vitest run $CASES -t "are not said beside the event.s other option"
# 1 failed: the provisional sentence stays after the confirmation.
lab_step last-fault-provisional-outlives provisional-sentence-outlives-a-confirmation packages/web npx vitest run $CASES -t "stays provisional. goes once a colleague confirms"
# 1 failed: "Confirmed 18:30 – 23:30." stays after the colleague's move (the place is not judged).
lab_step last-fault-sentence-outlives-place undo-offer-outlives-a-move-of-its-booking packages/web npx vitest run $CASES -t "goes once a colleague moves the confirmed booking elsewhere"
# 1 failed: the variant "answered": "Confirmed 19:30 – 00:30." goes before the owed read lands (the waitFor times out).
lab_step last-fault-no-grace owed-read-gives-a-sentence-no-grace packages/web npx vitest run $CASES -t "names the time it was confirmed at, theirs"
# 1 failed: no alert after the drop.
lab_step last-fault-held-drop-silent held-drop-says-nothing packages/web npx vitest run $CASES -t "a bar dropped while it is held for the wider search"
# 1 failed: the long sentence for a booking called off.
lab_step last-fault-called-off-long called-off-move-says-it-keeps-its-time packages/web npx vitest run $CASES -t "a move of an option called off a moment before"
# 1 failed: the long sentence after a read has landed since.
lab_step last-fault-read-since-long refusal-after-a-read-says-it-keeps-its-time packages/web npx vitest run $CASES -t "refused after a calendar read has landed since it went out"
# 1 failed: moveBookingMock called 2 times.
lab_step last-fault-mark-holds-nothing moved-refusal-mark-holds-nothing packages/web npx vitest run $CASES -t "while the bar.s own move is untold, holds the bar"
# 1 failed: the legend stays at "Doors 20:30".
lab_step last-fault-phase-mark-kept moved-refusal-keeps-the-phase-mark packages/web npx vitest run $CASES -t "a colleague putting it back before the calendar is read"
# 1 failed: no question; Undo is sent.
lab_step last-fault-undo-asks-nothing undo-of-a-time-confirmed-since-asks-nothing packages/web npx vitest run $CASES -t "Undo of a provisional time a colleague has confirmed since asks first"
# 1 failed: Undo sends 18:45 – 23:45.
lab_step last-fault-kept-enter-early kept-enter-done-before-the-reads packages/web npx vitest run $CASES -t "a kept Enter waits for the render in which the booking is the one now standing"
# 1 failed: the drag kept from before is sent.
lab_step last-fault-bar-unheard-release bar-drag-outlives-an-unheard-release packages/web npx vitest run $CASES -t "ends the bar.s drag whose release was never heard"
# 1 failed: the marker is saved.
lab_step last-fault-marker-unheard-release marker-drag-outlives-an-unheard-release packages/web npx vitest run $CASES -t "puts a marker back unsaved"
