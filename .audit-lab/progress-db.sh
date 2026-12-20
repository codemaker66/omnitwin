#!/usr/bin/env bash
# The sheet-tick and sheet-times suites' own databases. Their guards take only loopback databases named
# venviewer_progress_test and venviewer_timing_test, on any port, so they are made beside the job's platform
# database on the same disposable server, as CI makes them. Each suite migrates its own.
set -u
PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --no-psqlrc \
  --set=ON_ERROR_STOP=1 --command="CREATE DATABASE venviewer_progress_test" --command="CREATE DATABASE venviewer_timing_test"
