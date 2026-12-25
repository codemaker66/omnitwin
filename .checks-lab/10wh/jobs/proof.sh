#!/usr/bin/env bash
# Types, lint and the change's own suites first, and it stops there if one of them fails, so that a slip is known in minutes.
# Then the tests of others that touch it, the same tests with the rule taken out and with one fault planted at a time, and the PostgreSQL suites.
source "$(dirname "$0")/../lab.sh"
failed=0; T=src/__tests__
cd "$GITHUB_WORKSPACE" || exit 1
API="$T/rate-limit-team.test.ts $T/rate-limit-identity.test.ts"
OTHERS="$T/not-found-requests.test.ts $T/ws/diary-live.test.ts $T/ws/layout-live.test.ts $T/pool-work-after-a-commit.test.ts $T/sentry-timing-records.test.ts $T/sign-in-unavailable.test.ts $T/middleware/sign-in-ready.test.ts $T/middleware/clerk-keys.test.ts $T/middleware/clerk-email-team.test.ts $T/clerk-token-email-gate.test.ts $T/platform-postgres-shards.test.ts $T/required-postgres-suites-check.test.ts"
PINS_WEB="src/__tests__/dashboard.test.ts src/components/editor/__tests__/EventLinkedPlannerBootstrap.start.test.tsx src/components/editor/cockpit/__tests__/ShareLensPanel.client-link.test.tsx src/components/editor/__tests__/review-move-refusal.test.ts"
FILES=$(cd packages/api/src && ls middleware/{rate-limits,rate-limit-identity,team-token,clerk-keys,sign-in-ready}.ts ws/{diary-live,layout-socket}.ts index.ts routes/public-enquiries.ts)
keep="$RUNNER_TEMP/kept"; for f in $FILES; do mkdir -p "$keep/$(dirname "$f")"; cp "packages/api/src/$f" "$keep/$f"; done
back() { for f in $FILES; do cp "$keep/$f" "packages/api/src/$f"; done; }
# run <api|web> <log> <files>
run() { local part=$1 log=$2; shift 2; (cd "packages/$part" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run "$@") > "$log" 2>&1; }
tell() { grep -aE "^ *(×|✗| FAIL )|^ *(Tests|Test Files) " "$1" | sed 's/\x1b\[[0-9;]*m//g' | sort -u | cut -c1-240 | head -"${2:-14}"; }
# shellcheck disable=SC2086
{
CHANGED="src/index.ts src/middleware/clerk-keys.ts src/middleware/rate-limit-identity.ts src/middleware/rate-limits.ts src/middleware/sign-in-ready.ts src/middleware/team-token.ts src/scripts/run-platform-postgres-tests.ts src/ws/diary-live.ts src/ws/layout-socket.ts src/ws/socket-identity.ts $T/rate-limit-identity.test.ts $T/rate-limit-team-postgres.test.ts $T/rate-limit-team.test.ts $T/ws/diary-live.test.ts"
if timed pnpm --filter @omnitwin/api typecheck; then echo "TYPES: pass"; else echo "TYPES: FAIL"; failed=1; fi
if (cd packages/api && timed pnpm exec eslint $CHANGED); then echo "LINT: passes"; else echo "LINT: FAILS"; failed=1; fi
if timed run api "$LAB/logs/own.log" $API; then echo "FINISHED: passes"; tell "$LAB/logs/own.log" 3; else echo "FINISHED: FAILS"; failed=1; tail -220 "$LAB/logs/own.log"; fi
[ $failed -eq 0 ] || { echo "PROOF FAILED in its first steps; the rest was left out"; exit 1; }
if timed run api "$LAB/logs/others.log" $OTHERS; then echo "OTHERS api: pass"; tell "$LAB/logs/others.log" 3; else echo "OTHERS api: FAIL"; failed=1; tail -90 "$LAB/logs/others.log"; fi
if timed run web "$LAB/logs/web.log" $PINS_WEB; then echo "OTHERS web: pass"; tell "$LAB/logs/web.log" 3; else echo "OTHERS web: FAIL"; failed=1; tail -60 "$LAB/logs/web.log"; fi
node "$LAB/faults.mjs" as-before || failed=1
if run api "$LAB/logs/before.log" $API; then echo "BEFORE: passes, so nothing is proven"; failed=1; else echo "BEFORE: fails as it should"; tell "$LAB/logs/before.log" 40; fi
back
for name in $(node "$LAB/faults.mjs" names); do
  node "$LAB/faults.mjs" "$name" || { echo "FAULT $name: could not be planted"; failed=1; back; continue; }
  if run api "$LAB/logs/fault.log" $T/rate-limit-team.test.ts; then echo "FAULT $name: NOT NOTICED"; failed=1; else echo "FAULT $name: noticed"; tell "$LAB/logs/fault.log" 5; fi
  back
done
}
timed suites_db || exit 1
timed suites $T/rate-limit-team-postgres.test.ts $T/sign-in-ready-postgres.test.ts $T/public-enquiry-open-evening-postgres.test.ts $T/layout-traffic-limits-postgres.test.ts $T/guest-save-limits-postgres.test.ts $T/public-intake-limits-postgres.test.ts $T/supplier-reply-limit-postgres.test.ts $T/plan-load-postgres.test.ts $T/socket-identity-postgres.test.ts $T/socket-sign-in-deadline-postgres.test.ts $T/older-routes-answers-postgres.test.ts $T/older-routes-refuse-postgres.test.ts $T/plan-closed-postgres.test.ts || failed=1
node "$LAB/faults.mjs" db-the-wrong-column || failed=1
if suites $T/rate-limit-team-postgres.test.ts > "$LAB/logs/fault-db.log" 2>&1; then echo "FAULT db-the-wrong-column: NOT NOTICED"; failed=1; else echo "FAULT db-the-wrong-column: noticed"; tell "$LAB/logs/fault-db.log" 5; fi
back
[ $failed -eq 0 ] && echo "PROOF all as expected" || echo "PROOF FAILED"
exit $failed
