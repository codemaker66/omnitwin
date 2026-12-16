#!/usr/bin/env bash
# The sheet's doors from the doors phase only: chain 2, the API's reading on PostgreSQL. The timing suite on its own
# database, the sheet data's unit cases and the files beside them; the suite on the pushed head's rule, built; and the
# API's planted faults.
set -u
. .audit-lab/lib.sh
TIMING=src/__tests__/hallkeeper-timing-postgres.test.ts
UNIT=src/__tests__/services/hallkeeper-sheet-v2-data.test.ts
TIMING_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_timing_test
HEAD_BEFORE=f8771571b9c8001b5708a72ba2977aeda8959769
NEW_CASES="reads the seed.s wedding as before|gives each room of an event|never prints the doors an hour late|reads the Setup a plain click"

# The timing suite wants its own database on 127.0.0.1 (it migrates it itself): exit 0, prints "made".
lab_step make-timing-database - packages/api node -e "const { Client } = require('pg'); const c = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:55477/postgres' }); c.connect().then(() => c.query('CREATE DATABASE venviewer_timing_test')).then(() => c.end()).then(() => console.log('made'), (e) => { console.error(e); process.exit(1); });"

# exit 0, Tests 23 passed (23): one more case than the pushed head, the booking typed as the doors through the phase
# routes and the Diary.
lab_step timing-postgres - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run --reporter=verbose $TIMING
# exit 0, Tests 34 passed (34).
lab_step sheet-data-unit - packages/api npx vitest run --reporter=verbose $UNIT
# The files that read the sheet's times beside it: exit 0, all passed.
lab_step sheet-neighbours - packages/api npx vitest run src/__tests__/hallkeeper-pdf-v2.test.ts src/__tests__/hallkeeper-summary.test.ts src/__tests__/sheet-pdf-privacy.test.ts src/__tests__/sheet-release-identity.test.ts

# ---------------------------------------------------------------------------------------------------------------
# The whole timing suite on the pushed head's rule (the types file and the sheet's data, the types package built, as
# the API reads it from its build): exit 1, Tests 4 failed | 19 passed (23). Exactly the four named above fail:
#   the seed's wedding as seeded: eventStart 2026-09-19T12:00:00.000Z where 08:00 is expected (its Setup's end read);
#   each room: the gallery's eventStart 12:30Z where 10:00Z is expected (its Setup's end read);
#   the booking typed as the doors: after the start is pulled to 15:00, eventStart 2026-09-19T18:00:00.000Z (19:00 on
#   the clock, an hour after the guests) where 14:00Z is expected;
#   the plain click: after the start is pulled to 17:30, eventStart 2026-09-20T19:00:00.000Z where 16:30Z is expected.
# Then the types package is built clean again (exit 0) and the four pass (exit 0, 4 passed | 19 skipped).
# ---------------------------------------------------------------------------------------------------------------
lab_old $HEAD_BEFORE packages/types/src/sheet-brief.ts packages/api/src/services/hallkeeper-sheet-v2-data.ts
lab_step before-head-rule-pg - . sh -c "pnpm --filter @omnitwin/types build && cd packages/api && VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run --reporter=verbose $TIMING"
lab_step rebuild-types - . pnpm --filter @omnitwin/types build
lab_step new-cases-after-rebuild - packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "$NEW_CASES"

# ---------------------------------------------------------------------------------------------------------------
# Planted faults. Each step exits 1 with the cases named failing and the rest passing or skipped.
# ---------------------------------------------------------------------------------------------------------------
# The Diary's hour limit put back: 2 failed. The plain click's Setup stays at ["2026-09-20T18:00:00.000Z", 60] where
# it opens with the hire, [16:30Z, 150]; the booking typed as the doors keeps its Setup at [17:00Z, 60] where
# [14:00Z, 240] is expected.
lab_step fault-short-setup-left-behind-pg short-setup-left-behind packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "reads the Setup a plain click|never prints the doors an hour late"
# 2 failed of 23: "does not take an arrival with no room, in another room" (at its first toEqual: the arrival in no
# room read, eventStart 12:00Z) and "gives each room of an event the doors of its own room" (the gallery reads the
# hall's arrival, eventStart 12:00Z where 10:00Z is expected).
lab_step fault-every-room phases-read-from-every-room packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING
# 1 failed: "does not take an arrival with no room", at its first toEqual (eventStart 12:00Z).
lab_step fault-roomless-arrival roomless-arrival-read-as-this-rooms packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "does not take an arrival with no room"
# 1 failed: "never gives a booking the doors of another event", at its first toEqual (eventStart 12:00Z).
lab_step fault-another-event-pg doors-taken-from-another-linked-event packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "never gives a booking the doors of another event"
# 1 failed: the unit case of the same name.
lab_step fault-another-event-unit doors-taken-from-another-linked-event packages/api npx vitest run $UNIT -t "never gives a booking the doors of another event"
# 1 failed: the seed's wedding with its doors timed, setupBy 2026-09-19T09:00Z (the changeover time before 13:00).
lab_step fault-changeover-before-doors-pg changeover-rule-opens-setup-before-the-doors packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "reads the seed.s wedding as before"
# 1 failed: the unit case "never a changeover time before it", the same setupBy.
lab_step fault-changeover-before-doors-unit changeover-rule-opens-setup-before-the-doors packages/api npx vitest run $UNIT -t "never a changeover time before it"
# 1 failed: "arrival phase once it is timed in the room", its second toEqual (eventStart 08:00Z again).
lab_step fault-search-stops-at-start phase-search-stops-at-the-hire-start packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "arrival phase once it is timed in the room"
# 1 failed: "keeps the seed's wedding's doors at 13:00", its first toEqual (the arrival moved with the start: 13:00Z).
lab_step fault-start-edge-moves-doors phases-shift-by-the-start-edge packages/api env VENVIEWER_TIMING_TEST_DATABASE_URL=$TIMING_URL npx vitest run $TIMING -t "keeps the seed.s wedding.s doors at 13:00"
