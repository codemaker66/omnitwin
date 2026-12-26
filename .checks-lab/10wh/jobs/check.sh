#!/usr/bin/env bash
# The project's own checks on the finished change, and the database suites that sign people in.
source "$(dirname "$0")/../lab.sh"
timed change_alone || exit 1
failed=0
# Without the lab's own database address in the environment: the project's tests must see what they see in CI.
CHECK_SECONDS=${CHECK_SECONDS:-900} timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
timed suites_db || exit 1
at=src/__tests__
timed suites $at/onboarding-postgres.test.ts $at/clerk-offboarding-postgres.test.ts $at/venue-team-postgres.test.ts $at/venue-team-removal-postgres.test.ts $at/socket-identity-postgres.test.ts \
  $at/sign-in-ready-postgres.test.ts $at/plan-load-postgres.test.ts $at/role-vocabulary-postgres.test.ts $at/ops-handoff-access-postgres.test.ts $at/event-capability-coherence-postgres.test.ts \
  $at/client-event-schedule-postgres.test.ts $at/socket-sign-in-deadline-postgres.test.ts || failed=1
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
