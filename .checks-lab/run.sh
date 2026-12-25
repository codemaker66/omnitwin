#!/usr/bin/env bash
# Moving between pages: types, lint and tests, then the built site before and after, timed turn about on one machine.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
BASE=$(git merge-base HEAD origin/master)
# "Before" is this commit and check.sh compares with it. A lab branch that was pushed earlier keeps its old ancestor.
WANTED=$(tr -d '[:space:]' < "$LAB/base.txt")
[ "$BASE" = "$WANTED" ] || { echo "LAB wrong base: $BASE, wanted $WANTED. Push to a new lab branch, or bring base.txt up to date after a join."; exit 1; }
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }

if [ "$PART" = checks ]; then
  # The tests of what changed and of the pages it opens first, for a quick answer; then scripts/check.sh, whose lint,
  # types and related tests get all the time that is left (it says what it had to leave to CI).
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
case $PART in plants-*) cd "$WEB"; python3 "$LAB/plants.py" "$OUT" "${PART#plants-}/2"; exit $? ;; esac

if [ "$PART" = browser-e2e ]; then
  # The browser tests that open the changed pages, as CI runs them but without its second and third tries.
  cd "$WEB"
  E2E_PORT=4321 timeout 1320 pnpm exec playwright test $(grep . "$LAB/e2e.txt") --workers 2 --retries 0 --reporter line --max-failures 40 > "$OUT/e2e.log" 2>&1; code=$?
  echo "LAB e2e $code"; sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$OUT/e2e.log" | grep -E '^ *([0-9]+ (passed|failed|flaky|skipped|did not run)|\[[a-z]+\] ›)|^ +[0-9]+\) ' | sort -u | tail -60 | sed 's/^/LAB   /'
  exit $code
fi
# The front door's frame budget (public-acquisition-visual-performance.spec.ts), over and over, before and after turn about.
frames() {
  local bad=0
  for round in 1 2 3; do for b in before after; do
    [ "$(minutes)" -lt 19 ] || break 2
    dir=$ROOT; [ $b = before ] && dir=$ROOT/../before
    (cd "$dir/packages/web" && E2E_PORT=$([ $b = before ] && echo 4322 || echo 4321) timeout $(( 22 * 60 - ($(date +%s) - STARTED) )) pnpm exec playwright test public-acquisition-visual-performance -g "landing page" --repeat-each 6 --workers 1 --retries 0 --reporter line) > "$OUT/frames-$round-$b.log" 2>&1; code=$?
    # 124: stopped because the job's time was up, which says nothing about the page.
    [ $b = after ] && [ $code != 0 ] && [ $code != 124 ] && bad=1
    echo "LAB frames round $round $b, exit $code, $(minutes) min: $(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$OUT/frames-$round-$b.log" | grep -E '^ *[0-9]+ (passed|failed)' | tr -s ' \n' ' ')"
  done; done
  return $bad
}

# --- the built site, before and after -------------------------------------------------------------------------------
KEY=$(node "$LAB/key.mjs" 2> "$OUT/key.log") || KEY=pk_live_localbuildcheck
echo "LAB key found: $([ "$KEY" = pk_live_localbuildcheck ] && echo no || echo yes)"
if [ "$PART" = browser-hang ]; then
  # A page whose files never come: "Try again" by a mouse, a finger and the keyboard. The built site of this change alone.
  (cd "$WEB" && VITE_CLERK_PUBLISHABLE_KEY="$KEY" VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48444 pnpm exec vite build --outDir "$ROOT/lab-dist/after" --emptyOutDir) 2>&1 | sed "s#$KEY#KEY#g" > "$OUT/build-after.log"
  echo "LAB built: $(ls "$ROOT/lab-dist/after/assets" 2>/dev/null | wc -l) files after $(minutes) min"; cd "$WEB"
  timeout 300 node "$LAB/hang.mjs" "$ROOT/lab-dist/after" "$OUT/hang" > "$OUT/hang.log" 2>&1; code=$?; echo "LAB hang $code"; sed 's/^/LAB hang: /' "$OUT/hang.log" | head -60
  rm -rf "$ROOT/lab-dist"; echo "LAB done after $(minutes) min"; exit $code
fi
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
# time_moves <profile> <moves> <runs> <minute after which no new turn starts> [more options]
# The state before is known from earlier rounds and is here for the comparison: three of its runs to five of the new one.
time_moves() {
  local profile=$1 moves=$2 all=$3 until=$4 runs; shift 4
  for round in 1 2; do
    for b in $([ $round = 1 ] && echo before after || echo after before); do
      [ "$(minutes)" -lt "$until" ] || { echo "LAB no time left for $profile round $round $b"; return; }
      # The about page used to open part way down.
      local part_way=(); runs=$all; [ $b = before ] && { part_way=(--part-way "home>about"); runs=$(( all * 3 / 5 )); }
      timeout $(( 22 * 60 - ($(date +%s) - STARTED) )) node scripts/page-moves/measure.mjs --dist "$ROOT/lab-dist/$b" --profile "$profile" --moves "$moves" --runs "$runs" --pictures --out "$OUT/moves/$profile$TAG/$b" "${part_way[@]}" "$@" \
        >> "$OUT/moves-$profile$TAG-$b.log" 2>&1
    done
  done
}
TAG=""
case $PART in
  browser-public-desktop)
    time_moves desktop public 5 12; time_moves desktop-slow public 5 21 ;;
  browser-public-phone)
    time_moves phone public 5 21 ;;
  browser-public-phone-slow)
    time_moves phone-slow public 5 21 ;;
  browser-staff-desktop)
    for ms in 0 300; do
      node scripts/page-moves/measure.mjs --dist "$ROOT/lab-dist/after" --moves "desk>clients" --runs 3 --plant $ms --out "$OUT/plant" > "$OUT/plant-$ms.log" 2>&1
    done
    grep -h "desk>clients" "$OUT"/plant-*.log | sed 's/^/LAB plant 0 then 300 ms: /'
    time_moves desktop staff 5 21 ;;
  browser-staff-desktop-slow)
    time_moves desktop-slow staff 5 21 ;;
  browser-staff-phone)
    time_moves phone staff 5 21 ;;
  browser-staff-phone-slow)
    time_moves phone-slow staff 5 21 ;;
  browser-form)
    # The form is Clerk's: a stranger to sign-in, then a browser that has been to it before. Then the front door's frames.
    AS=(--as https://venviewer.com)
    TAG=-form; for p in desktop phone; do time_moves $p "home>signinform" 5 14 "${AS[@]}"; done
    TAG=-form-returning; for p in desktop phone; do time_moves $p "home>signinform" 5 14 "${AS[@]}" --returning; done
    node "$LAB/table.mjs" "$OUT/moves" | sed 's/^/LAB /'
    frames; code=$?; rm -rf "$ROOT/lab-dist"; echo "LAB done after $(minutes) min"; exit $code ;;
  browser-form-slow)
    AS=(--as https://venviewer.com)
    TAG=-form; for p in desktop-slow phone-slow; do time_moves $p "home>signinform" 5 21 "${AS[@]}"; done
    TAG=-form-returning; for p in desktop-slow phone-slow; do time_moves $p "home>signinform" 5 21 "${AS[@]}" --returning; done ;;
  browser-at-once)
    # Someone who presses at once, before anything can have come ahead; then the pages of the hall in 3D, to their first words.
    TAG=-at-once; time_moves desktop public 5 21 --settle 0; time_moves phone "home>login,home>about,about>rooms" 5 21 --settle 0
    TAG=-3d; time_moves desktop 3d 3 21; time_moves phone 3d 3 21 ;;
  browser-count)
    # Opening sooner must not mean asking more often: the live API takes 100 requests a minute from one person.
    timeout 1200 node "$LAB/count.mjs" "before=$ROOT/lab-dist/before" "after=$ROOT/lab-dist/after" > "$OUT/count.log" 2>&1; code=$?; echo "LAB count $code"; sed 's/^/LAB count: /' "$OUT/count.log" | tail -120
    rm -rf "$ROOT/lab-dist"; echo "LAB done after $(minutes) min"; exit $code ;;
  browser-back)
    # Back and Forward: where the page stands and what the enquiry form holds, in three browsers.
    printf '127.0.0.1 site.localhost api.localhost\n' | sudo tee -a /etc/hosts > /dev/null
    pnpm exec playwright install --with-deps firefox webkit > "$OUT/install.log" 2>&1 || tail -5 "$OUT/install.log" | sed 's/^/LAB /'
    bad=0
    for name in chromium firefox webkit; do timeout 700 node "$LAB/back.mjs" $name "before=$ROOT/lab-dist/before" "after=$ROOT/lab-dist/after" > "$OUT/back-$name.log" 2>&1; [ $? = 0 ] || bad=1; sed 's/^/LAB back: /' "$OUT/back-$name.log" | tail -40; done
    rm -rf "$ROOT/lab-dist"; echo "LAB done after $(minutes) min"; exit $bad ;;
  browser-look)
    timeout 1260 node "$LAB/look.mjs" "$ROOT/lab-dist/after" "$OUT/looks" > "$OUT/look.log" 2>&1; echo "LAB look $?"; sed 's/^/LAB look: /' "$OUT/look.log" | tail -140 ;;
esac
node "$LAB/table.mjs" "$OUT/moves" | sed 's/^/LAB /'
rm -rf "$ROOT/lab-dist"
echo "LAB done after $(minutes) min"
