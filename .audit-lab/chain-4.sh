#!/usr/bin/env bash
# The sheet's times from the event's doors: chain 4. Every live booking the seed writes (the demo week and the crowded
# day), read by the sheet on the default branch's code and on the change, side by side; the seed's wedding as served,
# through the web's own surfaces; the database suites beside the sheet's timing and the Diary's move; the move rule's
# new database cases on the default branch's code; and its planted faults on PostgreSQL.
set -u
. .audit-lab/lib.sh
SEED_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_sheet_seed_test
OLD=27c17a0b291e02cb71f9b199e312bbb680500f93
SHEET=packages/api/src/services/hallkeeper-sheet-v2-data.ts
BIND=packages/api/src/services/event-binding.ts
DECIDE=packages/api/src/services/decisions.ts
SURVEY=src/__tests__/zz-lab-seed-sheet-times.test.ts
PLATFORM_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test
DEMO_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_internal_demo_review_test
S6_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_s6_test
MOVES=src/__tests__/diary-move-reaches-event-postgres.test.ts
PROPOSALS=src/__tests__/window-proposals-postgres.test.ts
DECISIONS_PG=src/__tests__/decisions-postgres.test.ts
make_db() { lab_step "make-$1" - packages/api node -e "const { Client } = require('pg'); const c = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:55477/postgres' }); c.connect().then(() => c.query('CREATE DATABASE $2')).then(() => c.end()).then(() => console.log('made'), (e) => { console.error(e); process.exit(1); });"; }

# A database for the seed, migrated to the checkout, then seeded by the repository's own seed script. Each exits 0
# ("made", "migrated", then the seed's own "Seed complete.").
make_db seed-database venviewer_sheet_seed_test
lab_step migrate-seed-database - packages/api node -e "const { Pool } = require('pg'); const { drizzle } = require('drizzle-orm/node-postgres'); const { migrate } = require('drizzle-orm/node-postgres/migrator'); const p = new Pool({ connectionString: '$SEED_URL' }); migrate(drizzle(p), { migrationsFolder: 'drizzle' }).then(() => p.end()).then(() => console.log('migrated'), (e) => { console.error(e); process.exit(1); });"
lab_step run-the-seed - packages/api env DATABASE_URL=$SEED_URL npx tsx src/db/seed.ts

# The survey on the default branch's sheet code (it also writes the crowded day beside the seed): exit 0, 1 passed.
# It holds the seed's wedding to Setup from 06:00, guests in 09:00 and writes notes/seed-sheet-times-before.jsonl.
lab_old $OLD $SHEET
lab_probe seed-sheet-times.test.ts packages/api/$SURVEY
lab_step seed-sheet-times-before - packages/api env LAB_SHEET_RUN=before npx vitest run $SURVEY
# The same survey on the change: exit 0, 1 passed. The wedding reads Setup from 09:00, guests in 13:00; a booking whose
# stored rows hold no doors (read apart from the sheet's code, in SQL) reads exactly as before, and one whose rows hold
# doors reads them as guests in; the table is in notes/seed-sheet-times.md and in this step's log.
lab_probe seed-sheet-times.test.ts packages/api/$SURVEY
lab_step seed-sheet-times-after - packages/api env LAB_SHEET_RUN=after npx vitest run $SURVEY

# The wedding as served before and after, through the web's time card, print line and Day Board line: exit 0, 2 passed.
lab_probe web-sheet-surfaces.test.tsx packages/web/src/components/hallkeeper/__tests__/zz-lab-sheet-surfaces.test.tsx
lab_step web-sheet-surfaces-served - packages/web npx vitest run src/components/hallkeeper/__tests__/zz-lab-sheet-surfaces.test.tsx

# The database suites that read the sheet's times or move its phases: exit 0, all passed (the Diary's move with 2 new
# cases, the decisions with 1, the window proposals with 1).
lab_step platform-sheet-suites - packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES $DECISIONS_PG src/__tests__/booking-event-bind-postgres.test.ts src/__tests__/hallkeeper-phase-plan-postgres.test.ts src/__tests__/configuration-review-loop-postgres.test.ts src/__tests__/floor-changes-postgres.test.ts
make_db s6-database venviewer_s6_test
lab_step window-proposals - packages/api env VENVIEWER_S6_TEST_DATABASE_URL=$S6_URL npx vitest run $PROPOSALS
make_db demo-review-database venviewer_internal_demo_review_test
lab_step internal-demo-review - packages/api env VENVIEWER_INTERNAL_DEMO_TEST_DATABASE_URL=$DEMO_URL npx vitest run src/__tests__/internal-demo-review-postgres.test.ts

# ---------------------------------------------------------------------------------------------------------------
# The move rule's new database cases on the default branch's move (every phase by the start's move). Each step exits
# 1 with 1 failed, the rest skipped.
# ---------------------------------------------------------------------------------------------------------------
# Fails at expect(await placed(setup)).toEqual(["2026-11-21T10:00:00.000Z", 180, hall]): received [10:00, 240].
lab_old $OLD $BIND $DECIDE
lab_step before-start-edge-moves - packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES -t "when the booking.s start edge moves"
# Fails at the first expect: the Setup received at 2026-11-28T14:00 (moved five hours with the start).
lab_old $OLD $BIND $DECIDE
lab_step before-past-the-setup - packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES -t "start moves past the Setup.s end"
# Fails at the first expect(await where()): received the Setup [17:00, 120] and the speeches at 20:00.
lab_old $OLD $BIND $DECIDE
lab_step before-proposal-moves - packages/api env VENVIEWER_S6_TEST_DATABASE_URL=$S6_URL npx vitest run $PROPOSALS -t "moves the event.s phases with a proposal moved whole"
# Fails at expect(decision.assumptions).toContain("1 of its event's timed phases ..."): the decision says 2.
lab_old $OLD $BIND $DECIDE
lab_step before-decision-earlier-start - packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $DECISIONS_PG -t "prepares and carries out an earlier start"

# ---------------------------------------------------------------------------------------------------------------
# Planted faults on the move rule, on PostgreSQL. Each step exits 1 with the cases named failing.
# ---------------------------------------------------------------------------------------------------------------
# 2 failed: both new cases of the Diary's move (the Setup at [10:00, 240]; the Setup at 14:00).
lab_step fault-start-edge-pg phases-shift-by-the-start-edge packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES -t "when the booking.s start edge moves|start moves past the Setup.s end"
# 2 failed: "moves the phases by the move alone ... the room and the length change together" (the phases left in the
# Grand Hall) and "takes the room's phases to the room the booking moves to".
lab_step fault-left-in-old-room phases-left-in-the-old-room packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES -t "start moves past the Setup.s end|takes the room.s phases to the room"
# 1 failed: "moves the event's dates and its room's phases with the booking, forward and back" (the Setup not moved).
lab_step fault-diary-old-end diary-move-given-the-old-end packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES -t "forward and back"
# 1 failed: the proposal's case, at its last expect: moved whole, it is read as a change of length, so the Setup
# reads [17:00, 180] and the speeches stay at 21:00.
lab_step fault-proposal-old-end proposal-move-given-the-old-end packages/api env VENVIEWER_S6_TEST_DATABASE_URL=$S6_URL npx vitest run $PROPOSALS -t "moves the event.s phases with a proposal moved whole"
# 1 failed: the decision's case, at expect(decision.assumptions): it says 2 phases move, though the Diary moves 1.
lab_step fault-decision-start-edge-pg decision-shifts-by-the-start-edge packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $DECISIONS_PG -t "prepares and carries out an earlier start"
