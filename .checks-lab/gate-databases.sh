#!/usr/bin/env bash
# House checks lab: two of the API's PostgreSQL gates (event access, platform) name their own databases and accept
# them only on 127.0.0.1:55477, the port their CI job serves. This job's own PostgreSQL listens on 55476. So this
# starts a second disposable PostgreSQL on the runner at 55477, from the same image and with the same two databases
# as that CI job, sets the two variables as CI sets them, and runs the command it is given.
#   bash .checks-lab/gate-databases.sh <command> [<argument> ...]
# Hosted runner only: the server holds nothing but what these tests write, and it goes with the runner.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
[ "$#" -gt 0 ] || { echo "usage: gate-databases.sh <command> [<argument> ...]"; exit 2; }
IMAGE="mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811"
AT="postgresql://postgres:postgres@127.0.0.1:55477"
sql() {
  PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres \
    --no-psqlrc --quiet --tuples-only --set=ON_ERROR_STOP=1 --command="$1"
}
if ! sql "SELECT 1" > /dev/null 2>&1; then
  docker run --detach --name lab-gate-postgres \
    --env POSTGRES_USER=postgres --env POSTGRES_PASSWORD=postgres --env POSTGRES_DB=venviewer_platform_test \
    --publish 127.0.0.1:55477:5432 "$IMAGE" > /dev/null \
    || { echo "the second PostgreSQL could not be started"; exit 5; }
  # The image's first start answers on its socket only; an answer on the port means the server is up for good.
  for _ in $(seq 1 90); do sql "SELECT 1" > /dev/null 2>&1 && break; sleep 1; done
  sql "SELECT 1" > /dev/null || { echo "the second PostgreSQL did not answer on 127.0.0.1:55477"; docker logs --tail 40 lab-gate-postgres; exit 5; }
  sql "CREATE DATABASE venviewer_event_access_test" || { echo "the event access database could not be made"; exit 5; }
fi
export VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL="$AT/venviewer_event_access_test"
export VENVIEWER_PLATFORM_TEST_DATABASE_URL="$AT/venviewer_platform_test"
exec "$@"
