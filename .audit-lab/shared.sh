#!/usr/bin/env bash
# Shared by this lane's chains; source it after lib.sh. The client suites run on the database CI makes for them
# (empty: no migration, no table), made here beside the job's platform database on the same disposable server.
export VENVIEWER_DB_CLIENT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_db_client_test
PG_SUITE=src/__tests__/db-client-connection-wait-postgres.test.ts
NEON_SUITE=src/__tests__/db-client-connection-wait-neon-postgres.test.ts
MODEL=src/__tests__/db-client-connection-wait-model.test.ts
ROUTE=src/__tests__/connection-wait-route.test.ts
UNIT=src/__tests__/db-connection-wait.test.ts
DIETARY=src/__tests__/dietary-memory-errors.test.ts
PUSH=src/__tests__/push-postgres.test.ts
BEGIN_PG=src/__tests__/db-client-refused-begin-postgres.test.ts
BEGIN_NEON=src/__tests__/db-client-refused-begin-neon-postgres.test.ts
BEGIN_MODEL=src/__tests__/db-client-refused-begin-model.test.ts
ENDED=src/__tests__/db-client-ended-session-postgres.test.ts
# The commit this branch starts from: the code before the limit, the budget and the health checks.
BEFORE=27bfbf9b53e7fd0f2462a98c175c32c0d0dab8f6
OLD_FILES="packages/api/src/db/client.ts packages/api/src/index.ts packages/api/src/middleware/error-normalizer.ts packages/api/src/lib/errors.ts packages/api/src/middleware/require-editable-config.ts"
# Every case but the five that ask the pool's own health check, which the code before does not have, and the one of
# a body slow to arrive, which asks that nothing is refused: the code before refused nothing, it waited without end.
ON_THE_CODE_BEFORE='^(?!.*(a health check (while|whose)|body takes longer to arrive)).*$'
# The reader's probe of several waits in one request, the pool's two lines and repeated health checks.
SERIAL=src/__tests__/zz-lab-serial-waits.test.ts
# The reader's probe of the budget's edges: a body slow to arrive, a long handler, health checks while connecting.
EDGES=src/__tests__/zz-lab-budget-edges.test.ts
# A move's notices while every connection is in use (the migrated platform database), and the reading of every route
# that sends a notice after its write.
NOTICES=src/__tests__/notices-after-a-move-postgres.test.ts
WALKER=src/__tests__/notices-beside-the-request.test.ts
CATCHES=src/__tests__/refused-connection-answered-503.test.ts
DECISIONS=src/__tests__/decisions-postgres.test.ts
AI=src/__tests__/ai-assistant.test.ts
COMMANDS=src/__tests__/conversation-commands-postgres.test.ts
COMMANDS_DB=VENVIEWER_REQUESTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_lane9_test
# The reading of every request for pool work after its commit.
AFTER_COMMIT=src/__tests__/pool-work-after-a-commit.test.ts
# Master as merged: the marker move, the competitor watch and the proposal templates before this change reached them.
MASTER=7ac0b6ef4d99e0b20eb4ca1d0f1e17a701865c5d
MASTER_FILES="packages/api/src/routes/events.ts packages/api/src/routes/competitor-watch.ts packages/api/src/services/competitor-watch-data.ts packages/api/src/routes/proposal-templates.ts"
CLOSE_FILES="packages/api/src/db/connection-wait.ts packages/api/src/services/email.ts"
PUSHED_HEAD=bda33f2f95f5b32288cc64b35f523ed9d7cf6630
PUSHED_HEAD_FILES="packages/api/src/services/conversations.ts packages/api/src/services/rota.ts packages/api/src/routes/turnaround-rules.ts packages/api/src/routes/events.ts packages/api/src/routes/revenue-analytics.ts packages/api/src/db/connection-wait.ts packages/api/src/services/email.ts packages/api/src/routes/assets.ts"
# The pull request's first head: the routes before their notices ran beside the request, and the decision route
# before it passed a refusal on.
FIRST_HEAD=4781ad7d5ab29d941f1c4470b0fa3229e1e6d58e
FIRST_HEAD_ROUTES="packages/api/src/routes/configuration-reviews.ts packages/api/src/routes/enquiries.ts packages/api/src/routes/events.ts packages/api/src/routes/decisions.ts packages/api/src/routes/venue-team.ts packages/api/src/routes/revenue-analytics.ts packages/api/src/routes/reference-photos.ts packages/api/src/services/requests.ts"
