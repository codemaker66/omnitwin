#!/usr/bin/env bash
# The finished change on the master of the day: its own tests, the numbers of every address against the test's table, check.sh, the tests that only read its text, and the PostgreSQL suites around it.
source "$(dirname "$0")/../lab.sh"
cd "$GITHUB_WORKSPACE" || exit 1
failed=0; T=src/__tests__
quietly() { env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD "$@"; }
tell() { grep -aE "^ *(×|✗| FAIL )|^ *(Tests|Test Files) " "$1" | sed 's/\x1b\[[0-9;]*m//g' | sort -u | cut -c1-240 | head -14; }
# run <api|web> <log> <files>
run() { local part=$1 log=$2; shift 2; (cd "packages/$part" && quietly pnpm exec vitest run "$@") > "$log" 2>&1; }
# The change's own tests first: when one of them fails the long check is left out.
if timed run api "$LAB/logs/own.log" $T/rate-limit-team.test.ts $T/rate-limit-identity.test.ts $T/ws/line-sign-in.test.ts $T/ws/diary-live.test.ts $T/ws/line-address.test.ts; then echo "OWN: pass"; tell "$LAB/logs/own.log"
else tail -120 "$LAB/logs/own.log"; echo "CHECKS FAILED in the change's own tests; the long check was left out"; exit 1; fi
# The number of every address in the finished code, against the table in the test: a route that master has gained since is seen here.
cp "$LAB/route-numbers.test.ts" "packages/api/$T/zz-route-numbers.test.ts"
if node "$LAB/route-numbers.mjs" table packages/api/$T/rate-limit-team.test.ts "$LAB/results/table.json" && NUMBERS_TABLE="$LAB/results/table.json" NUMBERS_OUT="$LAB/results/numbers.json" timed run api "$LAB/logs/numbers.log" $T/zz-route-numbers.test.ts \
  && node "$LAB/route-numbers.mjs" whole packages/api/$T/rate-limit-team.test.ts "$LAB/results/numbers.json"; then echo "NUMBERS pass"; else echo "NUMBERS FAIL"; tell "$LAB/logs/numbers.log"; failed=1; fi
rm -f "packages/api/$T/zz-route-numbers.test.ts"
timed change_alone || exit 1
# Without the lab's own database address in the environment: the project's tests must see what they see in CI.
CHECK_SECONDS=${CHECK_SECONDS:-900} timed quietly bash scripts/check.sh || failed=1
# These read the limiter's or the lines' text without importing it, so check.sh does not know them.
if timed run api "$LAB/logs/readers-api.log" $T/pool-work-after-a-commit.test.ts $T/sentry-timing-records.test.ts; then echo "READERS api: pass"; tell "$LAB/logs/readers-api.log"; else echo "READERS api: FAIL"; tail -60 "$LAB/logs/readers-api.log"; failed=1; fi
if timed run web "$LAB/logs/readers-web.log" src/__tests__/dashboard.test.ts src/components/editor/__tests__/review-move-refusal.test.ts; then echo "READERS web: pass"; tell "$LAB/logs/readers-web.log"; else echo "READERS web: FAIL"; tail -60 "$LAB/logs/readers-web.log"; failed=1; fi
# The PostgreSQL suites, from packages/api. One that skips or does not run fails this job. Look for "SUITE" in the log.
timed suites_db || exit 1
timed suites $T/rate-limit-team-postgres.test.ts $T/sign-in-ready-postgres.test.ts $T/public-enquiry-open-evening-postgres.test.ts $T/layout-traffic-limits-postgres.test.ts $T/guest-save-limits-postgres.test.ts \
  $T/public-intake-limits-postgres.test.ts $T/supplier-reply-limit-postgres.test.ts $T/plan-load-postgres.test.ts $T/socket-identity-postgres.test.ts $T/socket-sign-in-deadline-postgres.test.ts \
  $T/older-routes-answers-postgres.test.ts $T/older-routes-refuse-postgres.test.ts $T/plan-closed-postgres.test.ts $T/onboarding-postgres.test.ts || failed=1
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
