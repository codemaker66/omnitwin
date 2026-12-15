#!/usr/bin/env bash
# The When ribbon, the booking a marker move names: chain 1, the route, its PostgreSQL suites and the types.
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
