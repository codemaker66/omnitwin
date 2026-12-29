#!/usr/bin/env bash
# House checks lab: the event-access suites accept one address only, 127.0.0.1:55477/venviewer_event_access_test.
# Runs inside platform-database.sh, which serves that port: makes the database once and hands it to the command given.
#   bash .checks-lab/event-access.sh [--unmigrated] <command> [<argument> ...]
# With --unmigrated it is handed over empty, for the repository's own gate, which migrates it itself.
# Hosted runner only: the server holds nothing but what these tests write, and it goes with the runner.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
MIGRATE=yes
if [ "${1:-}" = "--unmigrated" ]; then MIGRATE=no; shift; fi
NAME=venviewer_event_access_test
sql() { PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname="$1" --no-psqlrc --quiet --tuples-only --no-align --set=ON_ERROR_STOP=1 --command="$2"; }
[ "$(sql postgres "SELECT count(*) FROM pg_database WHERE datname = '$NAME'")" = 1 ] || sql postgres "CREATE DATABASE $NAME" || { echo "the event-access database could not be made"; exit 5; }
export VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55477/$NAME"
if [ "$MIGRATE" = yes ]; then
  ( cd packages/api && node --input-type=commonjs - <<'JS'
const { Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");
const { migrate } = require("drizzle-orm/node-postgres/migrator");
const pool = new Pool({ connectionString: process.env.VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL, max: 1 });
migrate(drizzle(pool), { migrationsFolder: "drizzle" })
  .then(() => pool.end(), (error) => pool.end().then(() => { throw error; }))
  .catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
JS
  ) || { echo "the event-access database could not be migrated"; exit 5; }
  WANTED=$(node -p 'require("./packages/api/drizzle/meta/_journal.json").entries.length')
  HELD=$(sql "$NAME" "SELECT count(*) FROM drizzle.__drizzle_migrations")
  [ "$HELD" = "$WANTED" ] || { echo "the event-access database holds $HELD of $WANTED migrations"; exit 5; }
fi
"$@"
