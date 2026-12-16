#!/usr/bin/env bash
# The payments suites' own database. Their guard (helpers/payments-db.ts) takes only a loopback database named
# venviewer_payments_test, on any port, so it is made beside the job's platform database on the same disposable
# server. Each suite migrates it itself, as in CI.
set -u
PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --no-psqlrc \
  --set=ON_ERROR_STOP=1 --command="CREATE DATABASE venviewer_payments_test"
