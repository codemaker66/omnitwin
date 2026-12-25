# half <0 | 1>: every second arm of the search, taken out one at a time, against all cases of the two suites of the erasure (the case that counts places left out: it holds places, not answers). Each on an empty, migrated database.
# The machine has 25 minutes with its set-up, so this stops itself after 19; FROM (in jobs/arms-*.sh) goes on from where it stopped.
API="$GITHUB_WORKSPACE/packages/api"; SERVICE="$API/src/services/people-retention.ts"; cp "$SERVICE" "$LAB/whole.ts"
FILES="src/__tests__/people-erasure-postgres.test.ts src/__tests__/people-erasure-spine-links-postgres.test.ts"
cases() { dropdb -p 55477 --if-exists --force venviewer_platform_test && createdb -p 55477 -T platform_empty venviewer_platform_test || return 9; rm -f "$LAB/logs/arm.json"
  (cd "$API" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run $FILES --no-file-parallelism --bail=1 -t '^(?!.*reads each table at no more places)' --reporter=json --outputFile="$LAB/logs/arm.json" > "$LAB/logs/arm.log" 2>&1); node "$LAB/read-report.mjs" "$LAB/logs/arm.json" "$1"; }
half() {
  timed suites_db || return 1
  (cd "$API" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD node --input-type=module -e 'import pg from "pg"; import { drizzle } from "drizzle-orm/node-postgres"; import { migrate } from "drizzle-orm/node-postgres/migrator"; const pool = new pg.Pool({ connectionString: process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL, max: 1 }); await migrate(drizzle(pool), { migrationsFolder: "drizzle" }); await pool.end();') || return 1
  createdb -p 55477 -T venviewer_platform_test platform_empty || return 1
  local all n name held=0 open=0 odd=0 from=$((${FROM:-0} + $1)); all=$(node "$LAB/take-out.mjs" "$LAB/whole.ts" - count)
  # With nothing taken out they must all pass, or nothing below means anything.
  cases "nothing taken out"; [ $? = 1 ] || { say "THE CASES DO NOT PASS AS THEY STAND"; tail -40 "$LAB/logs/arm.log"; return 1; }
  for ((n = from; n < all; n += 2)); do
    [ $SECONDS -lt ${JOBEND:-1140} ] || { say "TIME IS UP: go on with FROM=$((n - $1)) (arm $n of $all)"; odd=$((odd + 1)); break; }
    name=$(node "$LAB/take-out.mjs" "$LAB/whole.ts" "$SERVICE" $n) || return 1
    cases "$name"; case $? in 0) held=$((held + 1));; 1) open=$((open + 1));; *) odd=$((odd + 1)); tail -15 "$LAB/logs/arm.log";; esac
  done
  cp "$LAB/whole.ts" "$SERVICE"; say "$held arms held by a case, $open held by none, $odd not answered"; [ $odd = 0 ]
}
