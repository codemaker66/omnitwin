#!/usr/bin/env bash
# House checks lab: empties the disposable platform database on this runner (127.0.0.1:55477/venviewer_platform_test),
# so that what the repository's gate left there cannot decide what a planted fault shows. platform-database.sh then
# applies the checkout's migrations to it again.
# Hosted runner only: the server holds nothing but what these tests write, and it goes with the runner.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --no-psqlrc --set=ON_ERROR_STOP=1 \
  --command="DROP DATABASE IF EXISTS venviewer_platform_test WITH (FORCE)" --command="CREATE DATABASE venviewer_platform_test"
