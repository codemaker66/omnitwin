#!/usr/bin/env bash
# The project's own checks on a finished change (hosted.sh ... --head=<branch>). Copy this into <your folder>/jobs/ and name your PostgreSQL suites below.
source "$(dirname "$0")/../lab.sh"
timed change_alone || exit 1
failed=0
# Without the lab's own database address in the environment: the project's tests must see what they see in CI.
CHECK_SECONDS=${CHECK_SECONDS:-900} timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
# The PostgreSQL suites that touch the change, from packages/api. One that skips or does not run fails this job. Look for "SUITE" in the log.
SUITES="src/__tests__/sign-in-ready-postgres.test.ts src/__tests__/clerk-offboarding-postgres.test.ts src/__tests__/venue-team-removal-postgres.test.ts src/__tests__/venue-team-postgres.test.ts src/__tests__/onboarding-postgres.test.ts src/__tests__/socket-identity-postgres.test.ts src/__tests__/socket-sign-in-deadline-postgres.test.ts src/__tests__/plan-load-postgres.test.ts src/__tests__/plan-closed-postgres.test.ts src/__tests__/plan-new-postgres.test.ts src/__tests__/plan-save-postgres.test.ts src/__tests__/plan-save-mode-postgres.test.ts src/__tests__/plan-state-postgres.test.ts src/__tests__/plan-switches-postgres.test.ts src/__tests__/signed-in-guest-notes-postgres.test.ts"
if [ -n "$SUITES" ]; then
  timed suites_db || exit 1
  # shellcheck disable=SC2086
  timed suites $SUITES || failed=1
fi
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
