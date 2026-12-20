#!/usr/bin/env bash
# The client suites' own database, as CI makes it: empty, beside the job's platform database.
set -u
PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --no-psqlrc \
  --set=ON_ERROR_STOP=1 --command="CREATE DATABASE venviewer_db_client_test"
