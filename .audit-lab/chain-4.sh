#!/usr/bin/env bash
# The sheet's doors from the doors phase only: chain 4. Every live booking the seed writes (the demo week and the
# crowded day), read by the sheet on the default branch's code and on the change, side by side; the seed's wedding as
# served, through the web's own surfaces; the database suites beside the sheet's timing and the Diary's move; and the
# move rule's planted faults on PostgreSQL.
set -u
. .audit-lab/lib.sh
SEED_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_sheet_seed_test
DEFAULT_BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
SHEET=packages/api/src/services/hallkeeper-sheet-v2-data.ts
SURVEY=src/__tests__/zz-lab-seed-sheet-times.test.ts
PLATFORM_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test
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
# It holds the seed's wedding to Setup from 06:00, guests in 09:00, its four-hour Setup ending inside the booking.
lab_old $DEFAULT_BEFORE $SHEET
lab_probe seed-sheet-times.test.ts packages/api/$SURVEY
lab_step seed-sheet-times-before - packages/api env LAB_SHEET_RUN=before npx vitest run $SURVEY
# The same survey on the change: exit 0, 1 passed. The seed saves no arrival anywhere, so every booking reads exactly as
# on the default branch, the wedding and every other booking whose Setup ends inside it among them (0 read
# differently); the table is in notes/seed-sheet-times.md and in this step's log.
lab_probe seed-sheet-times.test.ts packages/api/$SURVEY
lab_step seed-sheet-times-after - packages/api env LAB_SHEET_RUN=after npx vitest run $SURVEY

# The wedding as served before and after, through the web's time card, print line and Day Board line: exit 0, 2 passed,
# both setup from 06:00, ready by and guests in at 09:00.
lab_probe web-sheet-surfaces.test.tsx packages/web/src/components/hallkeeper/__tests__/zz-lab-sheet-surfaces.test.tsx
lab_step web-sheet-surfaces-served - packages/web npx vitest run src/components/hallkeeper/__tests__/zz-lab-sheet-surfaces.test.tsx

# The database suites that read the sheet's times or move its phases: exit 0, all passed.
lab_step platform-sheet-suites - packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES $DECISIONS_PG src/__tests__/booking-event-bind-postgres.test.ts src/__tests__/hallkeeper-phase-plan-postgres.test.ts src/__tests__/configuration-review-loop-postgres.test.ts src/__tests__/floor-changes-postgres.test.ts
make_db s6-database venviewer_s6_test
lab_step window-proposals - packages/api env VENVIEWER_S6_TEST_DATABASE_URL=$S6_URL npx vitest run $PROPOSALS
lab_note "the internal review suite reads the sheet too, and takes only its own database on its own port: the pull request's own checks run it"

# ---------------------------------------------------------------------------------------------------------------
# Planted faults on the move rule, on PostgreSQL. Each step exits 1 with the cases named failing.
# ---------------------------------------------------------------------------------------------------------------
# 2 failed: both cases of the Diary's start edge (the Setup at [10:00, 240] where [10:00, 180]; the Setup at 14:00).
lab_step fault-start-edge-pg phases-shift-by-the-start-edge packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES -t "when the booking.s start edge moves|start moves past the Setup.s end"
# 2 failed: "moves the phases by the move alone ... the room and the length change together" (the phases left in the
# Grand Hall) and "takes the room's phases to the room the booking moves to".
lab_step fault-left-in-old-room phases-left-in-the-old-room packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES -t "start moves past the Setup.s end|takes the room.s phases to the room"
# 1 failed: "moves the event's dates and its room's phases with the booking, forward and back" (the Setup not moved).
lab_step fault-diary-old-end diary-move-given-the-old-end packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $MOVES -t "forward and back"
# 1 failed: the proposal's case, at its last expect: moved whole, it is read as a change of length.
lab_step fault-proposal-old-end proposal-move-given-the-old-end packages/api env VENVIEWER_S6_TEST_DATABASE_URL=$S6_URL npx vitest run $PROPOSALS -t "moves the event.s phases with a proposal moved whole"
# 1 failed: the decision's case, at expect(decision.assumptions): it says 2 phases move, though the Diary moves 1.
lab_step fault-decision-start-edge-pg decision-shifts-by-the-start-edge packages/api env VENVIEWER_PLATFORM_TEST_DATABASE_URL=$PLATFORM_URL npx vitest run $DECISIONS_PG -t "prepares and carries out an earlier start"
