#!/usr/bin/env bash
# House checks lab: the API's platform PostgreSQL tests accept one address only, 127.0.0.1:55477/venviewer_platform_test,
# with the checkout's migrations applied, as the repository's own checks serve it. This job's own PostgreSQL listens
# on 55476. So this starts a second disposable PostgreSQL on the runner at 55477 from the same image, applies the
# checkout's migrations to it once, sets the variable those tests read and runs the command it is given.
#   bash .checks-lab/platform-database.sh [--unmigrated] <command> [<argument> ...]
# With --unmigrated the database is handed over as it is, for the repository's own gate, which migrates it itself.
# Hosted runner only: the server holds nothing but what these tests write, and it goes with the runner.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
MIGRATE=yes
if [ "${1:-}" = "--unmigrated" ]; then MIGRATE=no; shift; fi
[ "$#" -gt 0 ] || { echo "usage: platform-database.sh [--unmigrated] <command> [<argument> ...]"; exit 2; }
IMAGE="mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811"
TARGET="postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test"
sql() {
  PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=venviewer_platform_test \
    --no-psqlrc --quiet --tuples-only --no-align --set=ON_ERROR_STOP=1 --command="$1"
}
if ! sql "SELECT 1" > /dev/null 2>&1; then
  docker run --init --detach --name lab-platform-postgres \
    --env POSTGRES_USER=postgres --env POSTGRES_PASSWORD=postgres --env POSTGRES_DB=venviewer_platform_test \
    --publish 127.0.0.1:55477:5432 "$IMAGE" > /dev/null \
    || { echo "the second PostgreSQL could not be started"; exit 5; }
  # The image's first start answers on its socket only; an answer on the port means the server is up for good.
  for _ in $(seq 1 90); do sql "SELECT 1" > /dev/null 2>&1 && break; sleep 1; done
  sql "SELECT 1" > /dev/null || { echo "the second PostgreSQL did not answer on 127.0.0.1:55477"; docker logs --tail 40 lab-platform-postgres; exit 5; }
fi
# How many of the checkout's migrations the database holds; 0 while it has no journal.
applied() { sql "SELECT count(*) FROM drizzle.__drizzle_migrations" 2> /dev/null || echo 0; }
if [ "$MIGRATE" = yes ]; then
  WANTED=$(node -p 'require("./packages/api/drizzle/meta/_journal.json").entries.length') || { echo "the migration journal could not be read"; exit 5; }
  if [ "$(applied)" != "$WANTED" ]; then
    # The same call the repository's gate makes, without its tests.
    ( cd packages/api && VENVIEWER_PLATFORM_TEST_DATABASE_URL="$TARGET" node --input-type=commonjs - <<'JS'
const { Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");
const { migrate } = require("drizzle-orm/node-postgres/migrator");
const pool = new Pool({ connectionString: process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL, max: 1 });
migrate(drizzle(pool), { migrationsFolder: "drizzle" })
  .then(() => pool.end(), (error) => pool.end().then(() => { throw error; }))
  .catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
JS
    ) || echo "the short migration failed"
    if [ "$(applied)" != "$WANTED" ]; then
      # The repository's own gate migrates before it tests; here only its migration is wanted.
      VENVIEWER_PLATFORM_TEST_DATABASE_URL="$TARGET" pnpm --filter @omnitwin/api test:platform-db > "${LAB_OUT:-.}/platform-gate-for-its-migration.log" 2>&1
      echo "the repository's gate was run for its migration (exit $?); its tests are not this step's result"
    fi
    [ "$(applied)" = "$WANTED" ] || { echo "the platform database is not migrated: $(applied) of $WANTED migrations"; exit 5; }
    echo "the platform database holds all $WANTED migrations"
  fi
fi
export VENVIEWER_PLATFORM_TEST_DATABASE_URL="$TARGET"
exec "$@"
