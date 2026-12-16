#!/usr/bin/env bash
# Shared by this lane's chains; source it after lib.sh. The suites of a BEGIN the database refuses run on the
# database CI makes for the client suites (empty: no migration, no table), made here beside the job's platform
# database on the same disposable server.
export VENVIEWER_DB_CLIENT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_db_client_test
PG_SUITE=src/__tests__/db-client-refused-begin-postgres.test.ts
NEON_SUITE=src/__tests__/db-client-refused-begin-neon-postgres.test.ts
MODEL=src/__tests__/db-client-refused-begin-model.test.ts
ENDED=src/__tests__/db-client-ended-session-postgres.test.ts
# The default branch before this change, with the same manifests but for this branch's patch.
BEFORE=7d0cc735da6fdb73ce3ba4aab83ee1f87d592300
