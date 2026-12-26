#!/usr/bin/env bash
# Types, lint and the change's own suites first, and it stops there if one of them fails, so that a slip is known in minutes.
# Then the tests of others that only read its text (check.sh, in the job beside this one, runs those that import it, and lints the web files), its own tests with the rule taken out and with one fault
# planted at a time, and its own PostgreSQL suite. The PostgreSQL suites of others are in the job beside this one too.
source "$(dirname "$0")/../lab.sh"
failed=0; T=src/__tests__
cd "$GITHUB_WORKSPACE" || exit 1
LINE="$T/ws/line-sign-in.test.ts"
API="$T/rate-limit-team.test.ts $T/rate-limit-identity.test.ts"
OTHERS="$T/ws/line-address.test.ts $T/ws/diary-live.test.ts $T/pool-work-after-a-commit.test.ts $T/sentry-timing-records.test.ts"
PINS_WEB="src/__tests__/dashboard.test.ts src/components/editor/__tests__/EventLinkedPlannerBootstrap.start.test.tsx src/components/editor/cockpit/__tests__/ShareLensPanel.client-link.test.tsx src/components/editor/__tests__/review-move-refusal.test.ts"
FILES=$(cd packages/api/src && ls middleware/{rate-limits,rate-limit-identity,minute-counts,team-token,clerk-keys,sign-in-ready}.ts ws/{diary-live,layout-socket}.ts index.ts routes/public-enquiries.ts)
keep="$RUNNER_TEMP/kept"; for f in $FILES; do mkdir -p "$keep/$(dirname "$f")"; cp "packages/api/src/$f" "$keep/$f"; done
back() { for f in $FILES; do cp "$keep/$f" "packages/api/src/$f"; done; }
# run <api|web> <log> <files>
run() { local part=$1 log=$2; shift 2; (cd "packages/$part" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run "$@") > "$log" 2>&1; }
tell() { grep -aE "^ *(×|✗| FAIL )|^ *(Tests|Test Files) " "$1" | sed 's/\x1b\[[0-9;]*m//g' | sort -u | cut -c1-240 | head -"${2:-14}"; }
# shellcheck disable=SC2086
{
CHANGED="src/index.ts src/middleware/clerk-keys.ts src/middleware/minute-counts.ts src/middleware/rate-limit-identity.ts src/middleware/rate-limits.ts src/middleware/sign-in-ready.ts src/middleware/team-token.ts src/scripts/run-platform-postgres-tests.ts src/ws/diary-live.ts src/ws/layout-socket.ts src/ws/socket-identity.ts $T/rate-limit-identity.test.ts $T/rate-limit-team-postgres.test.ts $T/rate-limit-team.test.ts $T/ws/diary-live.test.ts $LINE"
if timed pnpm --filter @omnitwin/api typecheck; then echo "TYPES: pass"; else echo "TYPES: FAIL"; failed=1; fi
if (cd packages/api && timed pnpm exec eslint $CHANGED); then echo "LINT: passes"; else echo "LINT: FAILS"; failed=1; fi
if timed run api "$LAB/logs/own.log" $API $LINE; then echo "FINISHED: passes"; tell "$LAB/logs/own.log" 3; else echo "FINISHED: FAILS"; failed=1; tail -220 "$LAB/logs/own.log"; fi
[ $failed -eq 0 ] || { echo "PROOF FAILED in its first steps; the rest was left out"; exit 1; }
if timed run api "$LAB/logs/others.log" $OTHERS; then echo "OTHERS api: pass"; tell "$LAB/logs/others.log" 3; else echo "OTHERS api: FAIL"; failed=1; tail -90 "$LAB/logs/others.log"; fi
if timed run web "$LAB/logs/web.log" $PINS_WEB; then echo "OTHERS web: pass"; tell "$LAB/logs/web.log" 3; else echo "OTHERS web: FAIL"; failed=1; tail -60 "$LAB/logs/web.log"; fi
# The number of every address, asked plainly in the code before the change and in the finished code.
numbers() { # <tree> <out>
  cp "$LAB/route-numbers.test.ts" "$1/packages/api/$T/zz-route-numbers.test.ts" && (cd "$1/packages/api" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD NUMBERS_TABLE="$LAB/results/table.json" NUMBERS_OUT="$2" pnpm exec vitest run $T/zz-route-numbers.test.ts) > "$LAB/logs/numbers.log" 2>&1; local s=$?
  rm -f "$1/packages/api/$T/zz-route-numbers.test.ts"; [ $s -eq 0 ] || tail -40 "$LAB/logs/numbers.log"; return $s
}
node "$LAB/route-numbers.mjs" table packages/api/$T/rate-limit-team.test.ts "$LAB/results/table.json" && timed second_tree before before.patch \
  && timed numbers "$TREES/before" "$LAB/results/numbers-before.json" && timed numbers "$GITHUB_WORKSPACE" "$LAB/results/numbers-after.json" \
  && node "$LAB/route-numbers.mjs" compare packages/api/$T/rate-limit-team.test.ts "$LAB/results/numbers-before.json" "$LAB/results/numbers-after.json" || { echo "NUMBERS FAIL"; failed=1; }
node "$LAB/faults.mjs" as-before || failed=1
if run api "$LAB/logs/before.log" $API; then echo "BEFORE: passes, so nothing is proven"; failed=1; else echo "BEFORE: fails as it should"; tell "$LAB/logs/before.log" 40; fi
back
for name in $(node "$LAB/faults.mjs" names); do
  node "$LAB/faults.mjs" "$name" || { echo "FAULT $name: could not be planted"; failed=1; back; continue; }
  case $name in a-line-*) noticing=$LINE ;; *) noticing=$API ;; esac
  if run api "$LAB/logs/fault.log" $noticing --bail=3; then echo "FAULT $name: NOT NOTICED"; failed=1; else echo "FAULT $name: noticed"; tell "$LAB/logs/fault.log" 5; fi
  back
done
}
timed suites_db || exit 1
timed suites $T/rate-limit-team-postgres.test.ts || failed=1
node "$LAB/faults.mjs" db-the-wrong-column || failed=1
if suites $T/rate-limit-team-postgres.test.ts > "$LAB/logs/fault-db.log" 2>&1; then echo "FAULT db-the-wrong-column: NOT NOTICED"; failed=1; else echo "FAULT db-the-wrong-column: noticed"; tell "$LAB/logs/fault-db.log" 5; fi
back
[ $failed -eq 0 ] && echo "PROOF all as expected" || echo "PROOF FAILED"
exit $failed
