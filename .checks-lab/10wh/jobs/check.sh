#!/usr/bin/env bash
# The project's own checks on a finished change (hosted.sh ... --head=<branch>). Copy this into <your folder>/jobs/ and name your PostgreSQL suites below.
source "$(dirname "$0")/../lab.sh"
timed change_alone || exit 1
failed=0
# Without the lab's own database address in the environment: the project's tests must see what they see in CI.
CHECK_SECONDS=${CHECK_SECONDS:-900} timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
# The PostgreSQL suites that touch the change, from packages/api. One that skips or does not run fails this job. Look for "SUITE" in the log.
SUITES="src/__tests__/people-erasure-postgres.test.ts src/__tests__/people-retention-switch.test.ts src/__tests__/events-made-for-guard.test.ts src/__tests__/pool-work-after-a-commit.test.ts src/__tests__/admin-dietary-retention.test.ts src/__tests__/run-cleanup.test.ts"
if [ -n "$SUITES" ]; then
  timed suites_db || exit 1
  # shellcheck disable=SC2086
  timed suites $SUITES || failed=1
fi
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
