#!/usr/bin/env bash
# The project's own checks on a finished change (hosted.sh ... --head=<branch>). Copy this into <your folder>/jobs/ and name your PostgreSQL suites below.
source "$(dirname "$0")/../lab.sh"
cd "$GITHUB_WORKSPACE" || exit 1
# The change's own tests first: when one of them fails the long check is left out.
OWN="src/__tests__/rate-limit-team.test.ts src/__tests__/rate-limit-identity.test.ts src/__tests__/ws/line-sign-in.test.ts"
# shellcheck disable=SC2086
(cd packages/api && timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run $OWN --reporter=dot > "$LAB/logs/own.log" 2>&1) || { tail -120 "$LAB/logs/own.log"; echo "CHECKS FAILED in the change's own tests; the long check was left out"; exit 1; }
timed change_alone || exit 1
failed=0
# Without the lab's own database address in the environment: the project's tests must see what they see in CI.
CHECK_SECONDS=${CHECK_SECONDS:-900} timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
# The PostgreSQL suites that touch the change, from packages/api. One that skips or does not run fails this job. Look for "SUITE" in the log.
T=src/__tests__
SUITES="${SUITES:-$T/sign-in-ready-postgres.test.ts $T/public-enquiry-open-evening-postgres.test.ts $T/layout-traffic-limits-postgres.test.ts $T/guest-save-limits-postgres.test.ts $T/public-intake-limits-postgres.test.ts $T/supplier-reply-limit-postgres.test.ts $T/plan-load-postgres.test.ts $T/socket-identity-postgres.test.ts $T/socket-sign-in-deadline-postgres.test.ts $T/older-routes-answers-postgres.test.ts $T/older-routes-refuse-postgres.test.ts $T/plan-closed-postgres.test.ts}"
if [ -n "$SUITES" ]; then
  timed suites_db || exit 1
  # shellcheck disable=SC2086
  timed suites $SUITES || failed=1
fi
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
