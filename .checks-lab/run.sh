#!/usr/bin/env bash
# Moving between pages: types, lint and tests, then the built site before and after, timed turn about on one machine.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
BASE=$(git merge-base HEAD origin/master)
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }

if [ "$PART" = check ]; then
  CHECK_SECONDS=1200 bash scripts/check.sh > "$OUT/check.log" 2>&1; code=$?
  tail -40 "$OUT/check.log" | sed 's/^/LAB /'; exit $code
fi

if [ "$PART" = checks ]; then
  cd "$WEB"; bad=0
  pnpm exec tsc --noEmit > "$OUT/tsc.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
  echo "LAB types $code"; grep 'error TS' "$OUT/tsc.log" | head -30 | sed 's/^/LAB   /'
  files=$(git diff --name-only --relative --diff-filter=d "$BASE" -- . | grep -E '^(src|e2e)/.*\.tsx?$')
  pnpm exec eslint --no-warn-ignored $files > "$OUT/eslint.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
  echo "LAB lint $code ($(echo "$files" | wc -l) files)"; [ $code = 0 ] || tail -40 "$OUT/eslint.log" | sed 's/^/LAB   /'
  for list in 1 2; do
    pnpm exec vitest run $(grep . "$LAB/tests-$list.txt") > "$OUT/tests-$list.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
    echo "LAB tests $list: $code"; sed 's/\x1b\[[0-9;]*m//g' "$OUT/tests-$list.log" | grep -E '^ *(FAIL|×|Tests |Test Files |AssertionError|TypeError|Error:)|Unhandled' | sort -u | head -40 | sed 's/^/LAB   /'
  done
  exit $bad
fi
if [ "$PART" = plants ]; then cd "$WEB"; python3 "$LAB/plants.py" "$OUT"; exit 0; fi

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
# time_moves <profile> <moves> <runs> <minute after which no new turn starts> [more options]
time_moves() {
  local profile=$1 moves=$2 runs=$3 until=$4; shift 4
  for round in 1 2; do
    for b in $([ $round = 1 ] && echo before after || echo after before); do
      [ "$(minutes)" -lt "$until" ] || { echo "LAB no time left for $profile round $round $b"; return; }
      # The about page used to open part way down.
      local part_way=(); [ $b = before ] && part_way=(--part-way "home>about")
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
    time_moves phone public 5 13; time_moves phone-slow public 5 21 ;;
  browser-staff-desktop)
    for ms in 0 300; do
      node scripts/page-moves/measure.mjs --dist "$ROOT/lab-dist/after" --moves "desk>clients" --runs 3 --plant $ms --out "$OUT/plant" > "$OUT/plant-$ms.log" 2>&1
    done
    grep -h "desk>clients" "$OUT"/plant-*.log | sed 's/^/LAB plant 0 then 300 ms: /'
    time_moves desktop staff 5 13; time_moves desktop-slow staff 5 21 ;;
  browser-staff-phone)
    time_moves phone staff 5 21 ;;
  browser-staff-phone-slow)
    time_moves phone-slow staff 5 21 ;;
  browser-form-look)
    TAG=-form
    time_moves desktop "home>signinform" 5 21 --as https://venviewer.com; time_moves phone "home>signinform" 5 21 --as https://venviewer.com
    TAG=-form-returning
    time_moves desktop "home>signinform" 5 21 --as https://venviewer.com --returning; time_moves phone "home>signinform" 5 21 --as https://venviewer.com --returning
    timeout 420 node "$LAB/look.mjs" "$ROOT/lab-dist/after" "$OUT/looks" > "$OUT/look.log" 2>&1; echo "LAB look $?"; sed 's/^/LAB look: /' "$OUT/look.log" | tail -90 ;;
esac
node "$LAB/table.mjs" "$OUT/moves" | sed 's/^/LAB /'
rm -rf "$ROOT/lab-dist"
echo "LAB done after $(minutes) min"
