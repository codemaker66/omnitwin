#!/usr/bin/env bash
# The conversation command suite's own database, as CI makes it: empty; the suite migrates it.
set -u
PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --no-psqlrc \
  --set=ON_ERROR_STOP=1 --command="CREATE DATABASE venviewer_lane9_test"
