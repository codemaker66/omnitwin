#!/usr/bin/env bash
# The When ribbon, the booking a marker move names: chain 1, the route, its PostgreSQL suites and the types; then the
# held bar, the event a bar belongs to, the owed reads and the bar under its own move, on the code before and with faults.
set -u
. .audit-lab/lib.sh

# The route's PostgreSQL suite: exit 0, Tests 30 passed (30).
lab_step postgres-phase-moves - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# The room-delete writers suite wants its own database on 127.0.0.1, made in the job's PostgreSQL first: exit 0,
# prints "made". (The same with the client tools: PGPASSWORD=postgres psql -h 127.0.0.1 -p 55477 -U postgres
# -c "CREATE DATABASE venviewer_lane9_test".) The suite migrates the new database itself.
lab_step make-requests-database - packages/api node -e "const { Client } = require('pg'); const c = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:55477/postgres' }); c.connect().then(() => c.query('CREATE DATABASE venviewer_lane9_test')).then(() => c.end()).then(() => console.log('made'), (e) => { console.error(e); process.exit(1); });"

# exit 0, Tests 12 passed (12): the two new rows are "an event phase moved into the room by its marker" and
# "an event phase made in the room by a marker move".
lab_step room-delete-writers - packages/api env VENVIEWER_REQUESTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_lane9_test npx vitest run src/__tests__/room-delete-writers-postgres.test.ts

# The suite that compares phaseMovesWithBooking with the SQL, and the rule's own unit cases: exit 0, all passed.
lab_step decisions-phase-shift - packages/api npx vitest run src/__tests__/decisions-postgres.test.ts src/__tests__/decisions.test.ts

# Types tests (the whole package): exit 0. The changed file alone: Tests 20 passed (20).
lab_step types-tests - packages/types npx vitest run

# Typechecks: exit 0. (The web typecheck passes only once the web half sends the move's booking.)
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck

# eslint on the changed files: exit 0, no output.
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/routes/events.ts src/__tests__/event-phase-moves-postgres.test.ts src/__tests__/room-delete-writers-postgres.test.ts
lab_step types-eslint-changed - packages/types node ./node_modules/eslint/bin/eslint.js src/event-phase-graph.ts src/index.ts src/__tests__/event-phase-graph.test.ts

# ---------------------------------------------------------------------------------------------------------------
# The new cases on the code before: the route as the branch head before this round has it, with this round's
# types and tests. Each step must exit 1 with exactly 1 failed (the rest skipped by -t), on the line named.
# ---------------------------------------------------------------------------------------------------------------

# Fails at expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_BOOKING_MOVED"]): received [200, undefined].
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-booking-on-another-day - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "planned before the booking moved to another day"

# Same line: received [200, undefined].
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-booking-in-another-room - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "planned before the booking moved to another room"

# Same line: received [200, undefined].
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-setup-only-move - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "only makes a Setup when it was planned before the booking moved"

# Same line: received [200, undefined].
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-released-booking - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "planned from a booking since released"

# Same line: received [409, "EVENT_PHASES_CHANGED"].
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-timed-phase-taken-along - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "took its timed phase along"

# Same line, after the held Diary move commits: received [200, undefined].
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-diary-move-holds-event - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "waits for a Diary move that holds the event"

# Fails at expect([stale.statusCode, body(stale).code]).toEqual([409, "EVENT_BOOKING_MOVED"]): received [200, undefined]
# (the move planned on the booking's old end is saved).
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-clear-down-set-again - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "sets a Clear-down again"

# Fails at expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_PHASE_OTHER_BOOKING"]): received [200, undefined].
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-phase-of-another-booking - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "an arrival inside a second live booking of the event in the same room"

# Fails at expect([response.statusCode, body(response).code]).toEqual([409, "EVENT_PHASE_EXISTS"]): received [500, ...].
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-keyed-create-race - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "the old phase POST made while the move waited"

# Fails at expect(told).toEqual(...): the arrival's row reads "Arrival phase changed: layout." and the breakdown's
# "layout, timings".
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-first-room-feed - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "first room a change of its times"

# Fails at expect(ours).toEqual(await feedOf(byPatch)): the move's rows name "layout, timings".
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/api/src/routes/events.ts
lab_step before-feed-like-a-patch - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts -t "PATCH of the same start and length"

# The contract before this round, with this round's types tests: exit 1, Tests 10 failed | 10 passed (20). Failing:
# six of the seven move cases ("refuses a change with no time to write..." passes) and all four bookingHoldsPhase
# cases (TypeError: bookingHoldsPhase is not a function).
lab_old 56369129a5efa0681f0fff34c25172c174296558 packages/types/src/event-phase-graph.ts
lab_step before-types-contract - packages/types npx vitest run src/__tests__/event-phase-graph.test.ts

# Pass on the code before by design (they guard against a rule built too strict or too loose), each caught by a
# fault below: "reads the booking's times as instants" (booking-times-compared-as-written); "has the event before
# a Diary move" (bookings-read-under-a-share-lock); "Clear-down left outside its own booking at the hours of the event's booking in another room"
# (other-booking-rule-ignores-rooms, phase-outside-the-named-booking-always-refused); "refuses to make an arrival
# the event already has" (template-branch-and-race-catch-out); the two marker-move rows of room-delete-writers
# (move-route-holds-no-room).

# ---------------------------------------------------------------------------------------------------------------
# Planted faults, each on the clean code. Each step exits 1; the cases named fail and every other case passes.
# ---------------------------------------------------------------------------------------------------------------

# 7 failed: "another day", "another room", "only makes a Setup", "since released" (each answered 200), "took its
# timed phase along" (EVENT_PHASES_CHANGED), "waits for a Diary move that holds the event" (200), "sets a
# Clear-down again" (its stale move answered 200).
lab_step fault-booking-check-taken-out booking-check-taken-out packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "took its timed phase along", answered [409, "EVENT_PHASES_CHANGED"].
lab_step fault-booking-check-after-phases booking-check-after-the-phase-check packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "reads the booking's times as instants", answered 409 where 200 is expected.
lab_step fault-booking-times-as-written booking-times-compared-as-written packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "planned before the booking moved to another room", answered 200.
lab_step fault-booking-room-not-compared booking-room-not-compared packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "sets a Clear-down again", at its stale move (answered 200).
lab_step fault-booking-end-not-compared booking-end-not-compared packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "planned from a booking since released", answered 200.
lab_step fault-released-counted-live released-booking-counted-live packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "waits for a Diary move that holds the event", answered 200.
lab_step fault-bookings-read-before-lock bookings-read-before-the-event-lock packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "has the event before a Diary move": PostgreSQL finds a deadlock and stops one side (the move answers
# 500, or the Diary move throws "deadlock detected").
lab_step fault-bookings-share-locked bookings-read-under-a-share-lock packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "an arrival inside a second live booking of the event in the same room", answered 200.
lab_step fault-other-booking-rule-out other-booking-rule-taken-out packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 2 failed: "sets a Clear-down again" and "Clear-down left outside its own booking at the hours of the event's booking in another room", each answered 409 EVENT_PHASE_OTHER_BOOKING.
lab_step fault-outside-always-refused phase-outside-the-named-booking-always-refused packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "Clear-down left outside its own booking at the hours of the event's booking in another room", answered 409 EVENT_PHASE_OTHER_BOOKING.
lab_step fault-other-booking-ignores-rooms other-booking-rule-ignores-rooms packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "an arrival inside a second live booking of the event in the same room", answered 200.
lab_step fault-other-booking-by-the-write other-booking-judged-by-the-write packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 2 failed: "first room a change of its times" and "PATCH of the same start and length" (rows name "layout").
lab_step fault-first-room-as-layout feed-names-a-first-room-as-layout packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 1 failed: "first room a change of its times" (no row for the arrival).
lab_step fault-first-room-no-row feed-skips-a-first-room-at-the-same-time packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# After make-requests-database in the same chain. 2 failed of 12: "an event phase moved into the room by its
# marker" and "an event phase made in the room by a marker move" (each answered 200, not 422).
lab_step fault-move-holds-no-room move-route-holds-no-room packages/api env VENVIEWER_REQUESTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_lane9_test npx vitest run src/__tests__/room-delete-writers-postgres.test.ts

# 1 failed: "the old phase POST made while the move waited", answered 500.
lab_step fault-keyed-create-race keyed-create-race-not-caught packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# 2 failed: "refuses to make an arrival the event already has" and "the old phase POST made while the move waited",
# each answered 500. (With the constraint's catch in place, the template branch alone changes no answer: the
# second arrival is refused 409 either way. So the branch is planted out together with the catch.)
lab_step fault-template-branch-and-catch template-branch-and-race-catch-out packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts

# Types faults, on the types tests. Each: 1 failed.
# "names the booking it was planned from, whole" (a move without its booking is taken).
lab_step fault-move-without-booking move-without-a-booking-taken packages/types npx vitest run src/__tests__/event-phase-graph.test.ts
# "holds a phase in its own room or in none, never one in another room".
lab_step fault-roomless-phase-not-held phase-in-no-room-held-by-no-booking packages/types npx vitest run src/__tests__/event-phase-graph.test.ts
# "does not hold a phase that only touches its start or its end".
lab_step fault-touching-edge-held phase-touching-an-edge-held packages/types npx vitest run src/__tests__/event-phase-graph.test.ts
# "holds a phase of no length at a place in it, its edges included, and none outside it".
lab_step fault-zero-length-edge-not-held phase-of-no-length-at-an-edge-not-held packages/types npx vitest run src/__tests__/event-phase-graph.test.ts

# ---------------------------------------------------------------------------------------------------------------
# The web cases new with the held bar, the event a bar belongs to, the owed reads and the bar under its own move.
# On the code before (the ribbon as the branch had it before this change): each step exits 1 with exactly 1 failed,
# on the line named.
# ---------------------------------------------------------------------------------------------------------------
RIBBON=packages/web/src/components/editor/cockpit/WhenRibbon.tsx
CASES=src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx
BEFORE=33b3fc7156b29f87c94d9923b7b2c5c5ebc94002

# Fails at expect(screen.queryByTestId("when-ribbon-ingot")).not.toBeNull(): received null (the search narrows
# again, the week's read fails, and the bar is gone behind "The Diary could not be reached").
lab_old $BEFORE $RIBBON
lab_step before-bar-held-back-to-the-week - packages/web npx vitest run $CASES -t "goes out to ninety days and comes back"
# Fails at the waitFor for the bar /^Booking b2/: the bar reads "Booking b1, 18:30 – 23:30" (the last event's
# booking, held while a wider search that never answers is out).
lab_old $BEFORE $RIBBON
lab_step before-kept-bar-of-the-last-event - packages/web npx vitest run $CASES -t "kept for its booking belongs to its event"
# Fails at expect(asked[0]).toBe(14): received 180 (the next event searched at the last one's width).
lab_old $BEFORE $RIBBON
lab_step before-width-of-the-last-event - packages/web npx vitest run $CASES -t "width of the search belongs to its event"
# Fails at the waitFor for calls greater than 2: received 2 (one failed read after the answered confirmation, then
# nothing reads again).
lab_old $BEFORE $RIBBON
lab_step before-confirmation-owes-a-read - packages/web npx vitest run $CASES -t "an answered confirmation owes a calendar read"
# Fails at the first expect(bar()).toContain("19:00"): the bar reads "18:45 – 23:45" (the first move's read moved it
# back while the second move was out).
lab_old $BEFORE $RIBBON
lab_step before-bar-under-its-own-move - packages/web npx vitest run $CASES -t "two quick moves on a slow calendar"
# Fails at the waitFor for "Move it" disabled: received false.
lab_old $BEFORE $RIBBON
lab_step before-move-it-under-a-held-bar - packages/web npx vitest run $CASES -t "asked before the bar was held"
# An existing case: fails at the waitFor for "Moved to" (the widened read fails once and, the bar being held, the
# question's read is never sent again; wideReads stays 1).
lab_old $BEFORE $RIBBON
lab_step before-widened-read-fails - packages/web npx vitest run $CASES -t "a move with no answer whose widened read fails"

# Pass on the code before by design (the rule was already there), each caught by its fault below:
# "is for the day shown" (kept-enter-keyed-without-its-day) and "never replaces a move.s open question"
# (moved-refusal-replaces-a-move-question).
lab_old $BEFORE $RIBBON
lab_step before-kept-enter-day - packages/web npx vitest run $CASES -t "is for the day shown"
lab_old $BEFORE $RIBBON
lab_step before-refusal-keeps-the-move-question - packages/web npx vitest run $CASES -t "never replaces a move.s open question"

# ---------------------------------------------------------------------------------------------------------------
# One planted fault per new rule, each on the clean code against its case: each step exits 1, 1 failed.
# ---------------------------------------------------------------------------------------------------------------
# Fails at expect(screen.queryByTestId("when-ribbon-ingot")).not.toBeNull(): received null.
lab_step fault-held-only-on-the-way-out bar-held-only-on-the-way-out packages/web npx vitest run $CASES -t "goes out to ninety days and comes back"
# Fails at the last untilQuiet: "Refreshing event times…" stays (the held bar's failed read is never sent again).
lab_step fault-held-bar-not-read-again held-bar-not-read-again packages/web timeout -k 15 300 npx vitest run $CASES -t "goes out to ninety days and comes back"
# Fails at expect(...confirm-hold...disabled).toBe(true) while the bar is held: received false.
lab_step fault-confirm-under-a-held-bar confirm-does-not-wait-for-a-held-bar packages/web npx vitest run $CASES -t "goes out to ninety days and comes back"
# Fails at the waitFor for "Move it" disabled: received false.
lab_step fault-held-bar-takes-a-move held-bar-takes-a-move packages/web npx vitest run $CASES -t "asked before the bar was held"
# Fails at the waitFor for the bar /^Booking b2/: it reads "Booking b1".
lab_step fault-kept-bar-outlives-event kept-bar-outlives-its-event packages/web npx vitest run $CASES -t "kept for its booking belongs to its event"
# Fails at expect(asked[0]).toBe(14): received 180.
lab_step fault-width-outlives-event search-width-outlives-its-event packages/web npx vitest run $CASES -t "width of the search belongs to its event"
# Fails at the waitFor for calls greater than 2: received 2.
lab_step fault-confirmation-owes-no-read answered-confirmation-owes-no-read packages/web npx vitest run $CASES -t "an answered confirmation owes a calendar read"
# Fails at the first expect(bar()).toContain("19:00"): it reads "18:45 – 23:45". (The same fault also fails "read
# before this planner.s own answer", in chain 4.)
lab_step fault-read-moves-the-bar read-during-own-move-moves-the-bar packages/web npx vitest run $CASES -t "two quick moves on a slow calendar"
# Fails at expect(moveBookingMock).not.toHaveBeenCalled(): 13:00 - 17:00 is sent for the next day.
lab_step fault-kept-enter-without-its-day kept-enter-keyed-without-its-day packages/web npx vitest run $CASES -t "is for the day shown"
# Fails at the waitFor for "Moved to 18:45": the notice stays "The phases could not be saved.".
lab_step fault-moved-refusal-replaces moved-refusal-replaces-a-move-question packages/web npx vitest run $CASES -t "never replaces a move.s open question"

# An existing case, on the code before: fails at the waitFor for "Confirm this time" enabled (it stays disabled while
# the calendar read owed after the answered move is out, and that read never answers in this case).
lab_old $BEFORE $RIBBON
lab_step before-confirm-after-an-answered-move - packages/web npx vitest run $CASES -t "names the time the Diary.s answer holds"
# The same rule as a fault on the clean code: the same case fails at the same line.
lab_step fault-owed-read-holds-confirming owed-read-holds-confirming packages/web npx vitest run $CASES -t "names the time the Diary.s answer holds"

# An existing case, on the code before: fails at expect(screen.queryByText("Undo")).toBeNull() (the read after the
# answer brings the same calendar as the one before it, so the bar's span and its Undo were never let go).
lab_old $BEFORE $RIBBON
lab_step before-early-colleague-read - packages/web npx vitest run $CASES -t "read before this planner.s own answer"
# The rule as a fault on the clean code: the same case fails at the same line.
lab_step fault-span-judged-by-a-new-picture bar-span-judged-by-a-new-picture packages/web npx vitest run $CASES -t "read before this planner.s own answer"

# The time a confirmation names. On the code before: exit 1, 2 failed, both at the waitFor for
# "Confirmed 19:30 – 00:30.": the notice names the time asked about, "Confirmed 18:30 – 23:30.", answered or not.
lab_old $BEFORE $RIBBON
lab_step before-confirmed-at-their-time - packages/web npx vitest run $CASES -t "names the time it was confirmed at, theirs"
# On the code before: exit 1, 1 failed, at expect(noticeText()).toBeNull(): the answer without a time is told at once
# as the time asked about.
lab_old $BEFORE $RIBBON
lab_step before-untimed-confirmation-answer - packages/web npx vitest run $CASES -t "answered without a time it can read"
# Faults on the clean code. Exit 1, 1 failed: the variant "answered", at the waitFor for "Confirmed 19:30 – 00:30."
# (it names 18:30 - 23:30); the variant "with no answer" passes.
lab_step fault-confirmed-names-the-time-asked confirmed-sentence-names-the-time-asked packages/web npx vitest run $CASES -t "names the time it was confirmed at, theirs"
# Exit 1, 1 failed: at the waitFor for "Confirmed 18:30 – 23:30." after the read lands (nothing is said).
lab_step fault-untimed-answer-untold untimed-confirmation-answer-told-by-no-read packages/web npx vitest run $CASES -t "answered without a time it can read"
