#!/usr/bin/env bash
# The whole PostgreSQL gate as the pull request's checks run it, every suite in its order on one database: the job's
# own case then meets what the suites before it left behind. It must exit 0.
set -u
. .audit-lab/lib.sh
lab_step platform-gate - . pnpm --filter @omnitwin/api test:platform-db
