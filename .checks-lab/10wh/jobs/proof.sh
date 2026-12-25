#!/usr/bin/env bash
# The tests of the change by themselves: on the finished code, on the code before it, and with one fault planted at a time. And the PostgreSQL suites that meet the limits.
source "$(dirname "$0")/../lab.sh"
failed=0; T=src/__tests__
cd "$GITHUB_WORKSPACE" || exit 1
API="$T/rate-limit-identity.test.ts"
WEB="src/lib/__tests__/when-looked-at.test.ts src/lib/__tests__/ask-again.test.tsx src/lib/__tests__/requests-live.test.ts src/pages/diary/hooks/__tests__/useDiaryLive.test.tsx src/pages/diary/hooks/__tests__/useCalendar.test.ts src/pages/hallkeeper/__tests__/DayBoardLive.test.tsx src/components/dashboard/__tests__/NotificationCenter.test.tsx src/components/requests/__tests__/RequestsProvider.returning.test.tsx"
LONG="src/components/dashboard/__tests__/DashboardLayout.test.tsx src/pages/diary/__tests__/DiaryBoardPage.test.tsx"
# Tests of others that read a file of this change as text, or hold a refusal to the letter. check.sh does not find the first kind.
PINS_API="$T/not-found-requests.test.ts $T/ws/diary-live.test.ts $T/pool-work-after-a-commit.test.ts $T/sentry-timing-records.test.ts"
PINS_WEB="src/__tests__/dashboard.test.ts src/components/editor/__tests__/EventLinkedPlannerBootstrap.start.test.tsx src/components/editor/cockpit/__tests__/ShareLensPanel.client-link.test.tsx src/components/editor/__tests__/review-move-refusal.test.ts"
FILES="packages/api/src/middleware/rate-limits.ts packages/api/src/middleware/rate-limit-identity.ts packages/api/src/ws/diary-live.ts packages/web/src/lib/when-looked-at.ts packages/web/src/lib/ask-again.ts packages/web/src/lib/requests-live.ts packages/web/src/pages/diary/hooks/useDiaryLive.ts packages/web/src/pages/diary/hooks/useCalendar.ts packages/web/src/components/dashboard/NotificationCenter.tsx packages/web/src/components/dashboard/DashboardLayout.tsx packages/web/src/pages/diary/DiaryBoardPage.tsx"
keep="$RUNNER_TEMP/kept"; for f in $FILES; do mkdir -p "$keep/$(dirname "$f")"; cp "$f" "$keep/$f"; done
back() { for f in $FILES; do cp "$keep/$f" "$f"; done; }
tests() { # tests <api|web> <log> [more of the web's files]
  local files=$API; [ "$1" = web ] && files="$WEB ${3:-}"
  # shellcheck disable=SC2086
  (cd "packages/$1" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run $files) > "$2" 2>&1
}
tell() { grep -aE "^ *(×|✗| FAIL )|^ *(Tests|Test Files) " "$1" | sed 's/\x1b\[[0-9;]*m//g' | sort -u | cut -c1-240 | head -"${2:-14}"; }
for part in api web; do
  if timed tests $part "$LAB/logs/$part.log" "$LONG"; then echo "FINISHED $part: passes"; tell "$LAB/logs/$part.log" 3; else echo "FINISHED $part: FAILS"; failed=1; tail -90 "$LAB/logs/$part.log"; fi
done
for part in api web; do
  pins=$PINS_API; [ $part = web ] && pins=$PINS_WEB
  # shellcheck disable=SC2086
  if (cd packages/$part && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run $pins) > "$LAB/logs/pins-$part.log" 2>&1; then echo "OTHERS $part: pass"; tell "$LAB/logs/pins-$part.log" 3; else echo "OTHERS $part: FAIL"; failed=1; tail -60 "$LAB/logs/pins-$part.log"; fi
done
# The code before: the pages' files as they stood; on the server the two rules taken back, for the test imports the numbers they brought.
base=$(cat "$LAB/base.txt"); git fetch -q --depth=1 origin "$base"
for f in requests-live.ts:lib useDiaryLive.ts:pages/diary/hooks useCalendar.ts:pages/diary/hooks NotificationCenter.tsx:components/dashboard DashboardLayout.tsx:components/dashboard DiaryBoardPage.tsx:pages/diary; do
  git show "$base:packages/web/src/${f#*:}/${f%%:*}" > "packages/web/src/${f#*:}/${f%%:*}" || failed=1
done
node "$LAB/faults.mjs" api-as-before || failed=1
for part in api web; do
  if tests $part "$LAB/logs/before-$part.log" "$LONG"; then echo "BEFORE $part: passes, so nothing is proven"; failed=1; else echo "BEFORE $part: fails as it should"; tell "$LAB/logs/before-$part.log" 30; fi
done
back
timed suites_db || exit 1
timed suites $T/public-enquiry-open-evening-postgres.test.ts $T/layout-traffic-limits-postgres.test.ts $T/guest-save-limits-postgres.test.ts $T/public-intake-limits-postgres.test.ts $T/supplier-reply-limit-postgres.test.ts $T/plan-load-postgres.test.ts $T/socket-identity-postgres.test.ts $T/socket-sign-in-deadline-postgres.test.ts $T/older-routes-answers-postgres.test.ts $T/older-routes-refuse-postgres.test.ts $T/plan-closed-postgres.test.ts || failed=1
for part in api web; do for name in $(node "$LAB/faults.mjs" names $part-); do
  [ "$name" = api-as-before ] && continue
  node "$LAB/faults.mjs" "$name" || { echo "FAULT $name: could not be planted"; failed=1; back; continue; }
  if tests $part "$LAB/logs/fault.log"; then echo "FAULT $name: NOT NOTICED"; failed=1; else echo "FAULT $name: noticed"; tell "$LAB/logs/fault.log" 5; fi
  back
done; done
# The same change laid over the change to the sign-in check that it lands after, with the real check and a provider that is away.
if git apply --whitespace=nowarn "$LAB/over-T1072.patch" && cp "$LAB/rate-limit-provider-away.test.ts" "packages/api/$T/"; then
  API="$API $T/rate-limit-provider-away.test.ts $T/sign-in-unavailable.test.ts $T/middleware/sign-in-ready.test.ts $T/middleware/clerk-keys.test.ts $T/not-found-requests.test.ts"
  if timed tests api "$LAB/logs/over.log"; then echo "OVER T-1072: passes"; tell "$LAB/logs/over.log" 3; else echo "OVER T-1072: FAILS"; failed=1; tail -90 "$LAB/logs/over.log"; fi
  if (cd packages/api && pnpm exec tsc --noEmit -p .) > "$LAB/logs/over-types.log" 2>&1; then echo "OVER T-1072 types: pass"; else echo "OVER T-1072 types: FAIL"; failed=1; tail -20 "$LAB/logs/over-types.log"; fi
  if pnpm exec eslint "packages/api/$T/rate-limit-provider-away.test.ts" > "$LAB/logs/over-lint.log" 2>&1; then echo "OVER T-1072 lint: passes"; else echo "OVER T-1072 lint: FAILS"; tail -20 "$LAB/logs/over-lint.log"; failed=1; fi
else echo "OVER T-1072: could not be laid"; failed=1; fi
[ $failed -eq 0 ] && echo "PROOF all as expected" || echo "PROOF FAILED"
exit $failed
