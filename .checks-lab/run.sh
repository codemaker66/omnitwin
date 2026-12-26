#!/usr/bin/env bash
# T-1080, the presses still over half a second on a phone: tests and lint, each fault put back once, then the built site
# before and after, timed turn about on one machine.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
BASE=$(tr -d '[:space:]' < "$LAB/base.txt")
git merge-base --is-ancestor "$BASE" HEAD || { echo "LAB wrong base: $BASE is not behind this tree"; exit 1; }
# check.sh compares with origin/master; here that is the state before this change, which is not on master yet.
git update-ref refs/remotes/origin/master "$BASE"
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }

if [ "$PART" = checks ]; then
  cd "$WEB"; bad=0
  for list in 1 2; do
    pnpm exec vitest run $(grep . "$LAB/tests-$list.txt") > "$OUT/tests-$list.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
    echo "LAB tests $list: $code after $(minutes) min"; sed 's/\x1b\[[0-9;]*m//g' "$OUT/tests-$list.log" | grep -E '^ *(FAIL|×|Tests |Test Files |AssertionError|TypeError|Error:)|Unhandled' | sort -u | head -40 | sed 's/^/LAB   /'
  done
  cd "$ROOT"
  CHECK_SECONDS=$(( 21 * 60 - ($(date +%s) - STARTED) )) bash scripts/check.sh > "$OUT/check.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
  echo "LAB check.sh $code after $(minutes) min"; sed 's/\x1b\[[0-9;]*m//g' "$OUT/check.log" | grep -E '^(-- |Note|check\.sh| *Tests |  - )' | sed 's/^/LAB   /'
  [ $code = 0 ] || tail -60 "$OUT/check.log" | sed 's/^/LAB   /'
  exit $bad
fi
if [ "$PART" = plants ]; then cd "$WEB"; python3 "$LAB/plants.py" "$OUT"; exit $?; fi
if [ "$PART" = browser-e2e ]; then
  # The browser tests that open the changed pages, as CI runs them but without its second and third tries.
  cd "$WEB"
  # What waits while a finger is on the glass, on a page of its own: read, never red.
  timeout 180 node "$LAB/held2.mjs" "$WEB/package.json" > "$OUT/held.log" 2>&1; sed 's/^/LAB held: /' "$OUT/held.log" | cut -c1-420
  if [ -f e2e/vite.built.config.ts ]; then # CI's own way since T-1056: the app is built once, and the hall is opened once before the first case
    pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$OUT/build-e2e.log" 2>&1; echo "LAB the app for the browser cases: exit $? after $(minutes) min"
    export E2E_WEB_SERVER=built E2E_WARM_UP=1; first="xvfb-run --auto-servernum"
  else first=""; fi
  tell() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1" | grep -E '^ *([0-9]+ (passed|failed|flaky|skipped|did not run)|\[[a-z]+\] ›)|^ +[0-9]+\) |^ *Error: ' | sort -u | tail -60 | sed 's/^/LAB   /'; }
  E2E_PORT=4321 timeout 1200 $first pnpm exec playwright test $(grep . "$LAB/e2e.txt") --workers 2 --retries 0 --reporter line --max-failures 40 --update-snapshots=none > "$OUT/e2e.log" 2>&1; code=$?
  echo "LAB e2e $code after $(minutes) min"; tell "$OUT/e2e.log"
  # The sign-in form with the page's old rules: the case that looks at its width has to say so.
  git show "$BASE:packages/web/src/pages/AuthPage.css" > src/pages/AuthPage.css
  pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$OUT/build-e2e-old.log" 2>&1
  E2E_PORT=4321 timeout 240 $first pnpm exec playwright test e2e/hallkeeper.spec.ts -g "unauthenticated navigation" --workers 1 --retries 0 --reporter line --update-snapshots=none > "$OUT/e2e-old.log" 2>&1; old=$?
  echo "LAB the sign-in form with its old rules: $([ $old = 0 ] && echo 'NOT CAUGHT' || echo CAUGHT)"; tell "$OUT/e2e-old.log"
  [ $old != 0 ] || code=1
  exit $code
fi

if [ "$PART" = browser-dead ]; then
  # The hall team's sheet and its neighbours on a line that dies, without a word, as the page opens. Before this change the sheet waited for good.
  (cd "$WEB" && VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48445 pnpm exec vite build --outDir "$ROOT/lab-dist/dead" --emptyOutDir) > "$OUT/build-dead.log" 2>&1
  echo "LAB built: $(ls "$ROOT/lab-dist/dead/assets" 2>/dev/null | wc -l) files after $(minutes) min"
  cd "$WEB"; bad=0
  ONLY=sheet,day-board,room-plans,event-day,diary,enquiries,sheet-check,handoff timeout 420 node "$LAB/dead.mjs" desk "$ROOT/lab-dist/dead" "$OUT/dead-desk" 50 press > "$OUT/dead-desk.log" 2>&1 || bad=1
  ONLY=sheet,day-board,room-plans PHONE=1 timeout 420 node "$LAB/dead.mjs" phone "$ROOT/lab-dist/dead" "$OUT/dead-phone" 50 press > "$OUT/dead-phone.log" 2>&1 || bad=1
  sed 's/^/LAB /' "$OUT/dead-desk.log" "$OUT/dead-phone.log" | cut -c1-900
  rm -rf "$ROOT/lab-dist"; echo "LAB done after $(minutes) min"; exit $bad
fi

# --- the built site, before and after -------------------------------------------------------------------------------
KEY=$(node "$LAB/key.mjs" 2> "$OUT/key.log") || KEY=pk_live_localbuildcheck
echo "LAB key found: $([ "$KEY" = pk_live_localbuildcheck ] && echo no || echo yes)"
git worktree add -q "$ROOT/../before" "$BASE"
(cd "$ROOT/../before" && pnpm install --frozen-lockfile --prefer-offline > "$OUT/before-install.log" 2>&1 && pnpm --filter @omnitwin/types build >> "$OUT/before-install.log" 2>&1)
build() {
  (cd "$1/packages/web" && VITE_CLERK_PUBLISHABLE_KEY="$KEY" VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48444 \
    pnpm exec vite build --outDir "$ROOT/lab-dist/$2" --emptyOutDir) 2>&1 | sed "s#$KEY#KEY#g" > "$OUT/build-$2.log"
}
build "$ROOT/../before" before & build "$ROOT" after & wait
for b in before after; do echo "LAB built $b: $(ls "$ROOT/lab-dist/$b/assets" 2>/dev/null | wc -l) files"; done
echo "LAB ready after $(minutes) min; before is $(git rev-parse --short "$BASE")"
cd "$WEB"
# time_moves <profile> <moves> <runs before> <runs after> <minute after which no new turn starts> <settle ms>...: turn about, twice.
time_moves() {
  local profile=$1 moves=$2 until=$5 settle b runs; local -A many=([before]=$3 [after]=$4); shift 5
  for round in 1 2; do for settle in "$@"; do
    for b in $([ $round = 1 ] && echo before after || echo after before); do
      [ "$(minutes)" -lt "$until" ] || { echo "LAB no time left for $profile settle $settle round $round $b"; return; }
      timeout $(( 23 * 60 - ($(date +%s) - STARTED) )) node scripts/page-moves/measure.mjs --dist "$ROOT/lab-dist/$b" --profile "$profile" --moves "$moves" --runs "${many[$b]}" --settle "$settle" --pictures \
        --out "$OUT/moves/$profile-$settle/$b" >> "$OUT/moves-$profile-$settle-$b.log" 2>&1
    done
  done; done
}
case $PART in
  browser-public-phone) time_moves phone "home>about,home>privacy" 3 5 21 1500 2000 3000 ;;
  # Four files at a time must not make the planner itself later.
  browser-plan-phone) time_moves phone "home>plan" 5 5 21 1500 2500 4000 ;;
  browser-staff-phone) time_moves phone "desk>dayboard,dayboard>sheet,sheet>dayboard" 5 9 21 1500 ;;
  browser-about-phone)
    time_moves phone "about>rooms,about>login" 6 10 15 1500
    # Every file of the planner once, on a good line and on a weak one, and as an iPhone's browser asks for them.
    for with in "chromium good" "chromium slow"; do timeout 200 node "$LAB/once.mjs" "$ROOT/lab-dist/after" "$OUT/once" $with > "$OUT/once-${with/ /-}.log" 2>&1 || bad=1; cut -c1-900 "$OUT/once-${with/ /-}.log" | sed 's/^/LAB /'; done
    pnpm exec playwright install --with-deps webkit > "$OUT/webkit.log" 2>&1 || echo "LAB no webkit"
    timeout 240 node "$LAB/once.mjs" "$ROOT/lab-dist/after" "$OUT/once" webkit good > "$OUT/once-webkit.log" 2>&1 || bad=1; cut -c1-900 "$OUT/once-webkit.log" | sed 's/^/LAB /' ;;
esac
node "$LAB/table.mjs" "$OUT/moves" | sed 's/^/LAB /'
rm -rf "$ROOT/lab-dist"
echo "LAB done after $(minutes) min"; exit ${bad:-0}
