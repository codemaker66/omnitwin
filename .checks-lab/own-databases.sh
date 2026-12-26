#!/usr/bin/env bash
# House checks lab: run behind platform-database.sh. Two suites accept one address only, each a database of its own beside the platform's
# (127.0.0.1:55477): the event access suites a migrated one, made here as a copy of the platform's, and the public enquiry suite an empty one.
#   bash .checks-lab/platform-database.sh bash .checks-lab/own-databases.sh <command> [<argument> ...]
# Hosted runner only: the server holds nothing but what these tests write, and it goes with the runner.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
AT="postgresql://postgres:postgres@127.0.0.1:55477"
sql() { PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --no-psqlrc --quiet --tuples-only --no-align --set=ON_ERROR_STOP=1 --command="$1"; }
have() { [ "$(sql "SELECT count(*) FROM pg_database WHERE datname = '$1'")" = 1 ]; }
have venviewer_event_access_test || sql "CREATE DATABASE venviewer_event_access_test TEMPLATE venviewer_platform_test" || { echo "the event access database could not be made"; exit 5; }
have venviewer_public_enquiry_test || sql "CREATE DATABASE venviewer_public_enquiry_test" || { echo "the public enquiry database could not be made"; exit 5; }
export VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL="$AT/venviewer_event_access_test" VENVIEWER_PUBLIC_ENQUIRY_TEST_DATABASE_URL="$AT/venviewer_public_enquiry_test"
exec "$@"
