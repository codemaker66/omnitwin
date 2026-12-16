#!/usr/bin/env bash
# The sheet's times from the event's doors: chain 1, the API's reading. The timing suite on its own PostgreSQL
# database, the sheet data's unit cases and the files beside them; the new database cases on the default branch's code;
# and the API's planted faults, the last of them the ribbon's default Setup read as doors through a rebuilt types package.
set -u
. .audit-lab/lib.sh
TIMING=src/__tests__/hallkeeper-timing-postgres.test.ts
UNIT=src/__tests__/services/hallkeeper-sheet-v2-data.test.ts
TIMING_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_timing_test
OLD=27c17a0b291e02cb71f9b199e312bbb680500f93
SHEET=packages/api/src/services/hallkeeper-sheet-v2-data.ts
BIND=packages/api/src/services/event-binding.ts

# The timing suite wants its own database on 127.0.0.1 (it migrates it itself): exit 0, prints "made".
lab_step make-timing-database - packages/api node -e "const { Client } = require('pg'); const c = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:55477/postgres' }); c.connect().then(() => c.query('CREATE DATABASE venviewer_timing_test')).then(() => c.end()).then(() => console.log('made'), (e) => { console.error(e); process.exit(1); });"

# exit 0, Tests 22 passed (22): the 12 cases it had and 10 new ones.
lab_step timing-postgres - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING
# exit 0, all passed (5 new cases under "bookingTiming").
lab_step sheet-data-unit - packages/api npx vitest run $UNIT
# The files that read the sheet's times beside it: exit 0, all passed.
lab_step sheet-neighbours - packages/api npx vitest run src/__tests__/hallkeeper-pdf-v2.test.ts src/__tests__/hallkeeper-summary.test.ts src/__tests__/sheet-pdf-privacy.test.ts src/__tests__/sheet-release-identity.test.ts

# ---------------------------------------------------------------------------------------------------------------
# The new database cases on the default branch's code. Each step exits 1 with 1 failed, the rest skipped.
# ---------------------------------------------------------------------------------------------------------------
# Fails at expect(await resolveTiming(db, w.config, w.eventId)).toEqual(doors): received eventStart
# 2026-09-19T08:00:00.000Z, setupBy 2026-09-19T05:00:00.000Z, bufferMinutes 180 (Setup from 06:00, guests in 09:00).
lab_old $OLD $SHEET
lab_step before-seed-wedding - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "reads the seed.s wedding as setup from 09:00"
# Fails at the second toEqual, after the arrival is timed: received eventStart 08:00, setupBy 06:30, bufferMinutes 90.
lab_old $OLD $SHEET
lab_step before-arrival-timed - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "arrival phase once it is timed in the room"
# Fails at the hall's toEqual: received eventStart 08:00, setupBy null, bufferMinutes null.
lab_old $OLD $SHEET
lab_step before-each-room - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "gives each room of an event the doors of its own room"
# Fails at the toEqual after the Friday booking is released: received eventStart 2026-09-19T08:00, setupBy 07:00.
lab_old $OLD $SHEET
lab_step before-later-booking - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "reads the doors of the booking the sheet is for"
# Fails at the toEqual: received eventStart 2026-09-19T08:00, setupBy 2026-09-18T19:00, bufferMinutes 780.
lab_old $OLD $SHEET
lab_step before-earlier-phase - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "opens the setup window at an earlier phase of the event in the room"
# Fails at expect(sheetTimes(sheet)).toMatchObject: setupFrom 05:00, readyBy and guestsIn 08:00.
lab_old $OLD $SHEET
lab_step before-every-surface - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "prints the seed.s wedding with the same three hours"
# The Diary's move as the default branch has it (every phase by the start's move): fails at the first toEqual after the
# start moves to 10:00, received eventStart 2026-09-19T13:00:00.000Z (guests in 14:00) where 12:00 is expected.
lab_old $OLD $BIND
lab_step before-start-edge-doors - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "keeps the seed.s wedding.s doors at 13:00"
# The Diary's move as the default branch has it: fails at the Setup's place after the start is pulled to 17:30,
# received ["2026-09-20T16:30:00.000Z", 60] (moved with the start) where it stays at 18:00.
lab_old $OLD $BIND
lab_step before-short-setup-stays - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "reads the Setup a plain click on the ribbon"
# Pass on the old code by design (they hold what must not change), each caught by a fault below: "does not take an
# arrival with no room" (roomless-arrival-read-as-this-rooms, phases-read-from-every-room), "never gives a booking the
# doors of another event" (doors-taken-from-another-linked-event) and "reads the Setup a plain click on the ribbon
# saved as no doors" (ribbon-default-setup-read-as-doors, the last steps): exit 0, 3 passed.
lab_old $OLD $SHEET
lab_step before-guards-pass - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "does not take an arrival with no room|never gives a booking the doors of another event|reads the Setup a plain click on the ribbon"

# ---------------------------------------------------------------------------------------------------------------
# Planted faults on the change. Each step exits 1 with the cases named failing and the rest passing or skipped.
# ---------------------------------------------------------------------------------------------------------------
# 2 failed of 22: "does not take an arrival with no room" (its first toEqual: eventStart 12:00, the arrival in no room
# read) and "gives each room of an event the doors of its own room" (the gallery's first toEqual: eventStart 12:00).
lab_step fault-every-room phases-read-from-every-room packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING
# 1 failed: "does not take an arrival with no room", at its first toEqual (eventStart 12:00).
lab_step fault-roomless-arrival roomless-arrival-read-as-this-rooms packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "does not take an arrival with no room"
# 1 failed: "never gives a booking the doors of another event", at its first toEqual (eventStart 12:00).
lab_step fault-another-event-pg doors-taken-from-another-linked-event packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "never gives a booking the doors of another event"
# 1 failed: the unit case of the same name.
lab_step fault-another-event-unit doors-taken-from-another-linked-event packages/api npx vitest run $UNIT -t "never gives a booking the doors of another event"
# 1 failed: the seed's wedding, setupBy 2026-09-19T09:00 (the changeover time before 13:00) where 08:00 is expected.
lab_step fault-changeover-before-doors-pg changeover-rule-opens-setup-before-the-doors packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "reads the seed.s wedding as setup from 09:00"
# 1 failed: the unit case "never a changeover time before it", the same setupBy.
lab_step fault-changeover-before-doors-unit changeover-rule-opens-setup-before-the-doors packages/api npx vitest run $UNIT -t "never a changeover time before it"
# 1 failed: "arrival phase once it is timed in the room", its second toEqual (eventStart 08:00 again).
lab_step fault-search-stops-at-start phase-search-stops-at-the-hire-start packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "arrival phase once it is timed in the room"
# 1 failed: "keeps the seed's wedding's doors at 13:00", its first toEqual (eventStart 13:00, setupBy 09:00, 240).
lab_step fault-start-edge-moves-doors phases-shift-by-the-start-edge packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "keeps the seed.s wedding.s doors at 13:00"

# The ribbon's default Setup read as doors, planted in the types package and built, as the API reads that package from
# its build: exit 1, 1 failed, "reads the Setup a plain click on the ribbon saved as no doors" at its first toEqual
# (eventStart 2026-09-19T19:00:00.000Z, setupBy 18:00, bufferMinutes 60: Setup from 19:00, guests in 20:00).
lab_step fault-ribbon-default-pg ribbon-default-setup-read-as-doors . sh -c "pnpm --filter @omnitwin/types build && cd packages/api && VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t 'reads the Setup a plain click on the ribbon'"
# The types package built again from the change, so nothing after reads the fault: exit 0. Then the case passes: exit 0.
lab_step rebuild-types - . pnpm --filter @omnitwin/types build
lab_step ribbon-default-pg-after - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "reads the Setup a plain click on the ribbon"
# The hire's Setup of an hour or less given a new start (the API's own source): exit 1, 1 failed, the same case at the
# Setup's place after the start is pulled to 17:30: received ["2026-09-20T16:30:00.000Z", 150].
lab_step fault-short-setup-reopened short-setup-reopened packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "reads the Setup a plain click on the ribbon"
# An hour of Setup left unread only from the booking's start, planted in the types package and built: exit 1, 1 failed,
# the same case at its last toEqual (eventStart 2026-09-20T19:00:00.000Z: guests in 20:00). Then built clean again
# (exit 0) and the case passes (exit 0).
lab_step fault-short-setup-off-start-pg short-setup-read-as-doors-off-the-start . sh -c "pnpm --filter @omnitwin/types build && cd packages/api && VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t 'reads the Setup a plain click on the ribbon'"
lab_step rebuild-types-again - . pnpm --filter @omnitwin/types build
lab_step plain-click-pg-after-again - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "reads the Setup a plain click on the ribbon"
