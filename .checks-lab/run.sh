#!/usr/bin/env bash
# The Day Board on a phone: the staff header lies over the next action while the page is scrolled through its first screen. browser-board: the stronger case on the page as it was (must be red) and as mended (must be green, at two speeds), two mistakes that it must see,
# and what stands where at four sizes, before and after, with pictures. browser-board-all: every case of the Day Board, the staff shell and the hallkeeper's pages on the mended page, and the accessibility audit. joined-checks: types, lint, the cases counted, style readers and page tests.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); mkdir -p "$OUT/shots"
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
STYLE=$WEB/src/pages/hallkeeper/day-board.css; cp "$STYLE" "$OUT/style.now"; export CI=1 E2E_WEB_SERVER=built LAB_SHOTS=$OUT/shots; PORT=5530; bad=0
build() { ( cd "$WEB" && pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$OUT/build.log" 2>&1 ); local code=$?; echo "LAB built, $1: $code after $(minutes) min"; [ "$code" = 0 ] || { tail -15 "$OUT/build.log" | sed 's/^/LAB   /'; bad=1; }; return $code; }
# <name of the play> <file> <words of the title, or "" for all> <how often>
play() { PORT=$((PORT + 1)); local log="$OUT/play-$PORT.log"; local pick=(); [ -n "$3" ] && pick=(-g "$3"); ( cd "$WEB"; LAB_NAME=$1 E2E_PORT=$PORT timeout 900 xvfb-run --auto-servernum pnpm exec playwright test $2 "${pick[@]}" --retries=0 --workers=1 --repeat-each="$4" --update-snapshots=none --reporter=list > "$log" 2>&1 ); local code=$?
  echo "LAB $1 ($2), $4 rounds: $code after $(minutes) min: $(plain "$log" | grep -aE '^ +[0-9]+ (passed|failed|flaky|skipped|did not run)' | tr -s ' \n' ' ')"
  plain "$log" | grep -aE '^ *LABB |^ *✘|^ *(Error|TimeoutError)|^ *[+-] +"?scrolled|^ *\+ |^ *> [0-9]+ \|' | sed 's/^ *//' | sort | uniq -c | sort -rn | head -40 | cut -c1-330 | sed 's/^/LAB   /'; }
plant() { FROM=$2 TO=$3 node -e 'const fs=require("fs"),f=process.argv[1],s=fs.readFileSync(f,"utf8"),{FROM,TO}=process.env;if(s.split(FROM).length!==2)throw new Error((s.split(FROM).length-1)+" places: "+FROM);fs.writeFileSync(f,s.replace(FROM,()=>TO))' "$1" || { echo "LAB NO PLACE FOR THE MISTAKE"; bad=1; }; }
CASE="reads the rooms down a phone one to a row"; RULE='.dashboard-layout-header:has(~ .dashboard-layout-main .dayboard[data-layout="phone"]) { position: relative; }'
joined() {
    said() { local code=$1 name=$2; [ "$code" = 0 ] || bad=1; echo "LAB $name: $code after $(minutes) min"; plain "$OUT/$name.log" | grep -aE "error TS| error |^/.*\.(ts|tsx)$|FAIL|AssertionError|Tests |Test Files " | head -40 | cut -c1-260 | sed 's/^/LAB   /'; }
    pnpm --filter @omnitwin/types build > "$OUT/types.log" 2>&1; said $? types
    pnpm --filter @omnitwin/web typecheck > "$OUT/types-web.log" 2>&1; said $? types-web
    ( cd "$WEB" && pnpm exec eslint e2e/day-board.spec.ts > "$OUT/lint-case.log" 2>&1 ); said $? lint-case; tail -3 "$OUT/lint-case.log" | cut -c1-240 | sed 's/^/LAB   /'
    ( cd "$WEB" && pnpm exec vitest run src/pages/hallkeeper src/components/dashboard src/components/hallkeeper src/components/requests src/pages/__tests__/guest-paper-css.test.ts src/__tests__ > "$OUT/page-tests.log" 2>&1 ); said $? page-tests
    pnpm --filter @omnitwin/web exec playwright test --list --update-snapshots=none --reporter=json > "$OUT/inventory.json" 2> "$OUT/inventory.err"; node "$LAB/inventory.mjs" "$ROOT" "$OUT/inventory.json" || bad=1
    node --test --test-reporter=tap .github/gpu/*.test.mjs > "$OUT/github-gpu.log" 2>&1; said $? github-gpu; echo "LAB   github-gpu: $(grep -aE '^# (tests|pass|fail|skipped) ' "$OUT/github-gpu.log" | tr '\n' ' ')"
}
case $PART in
  browser-board)
    node "$LAB/make-specs.mjs" "$WEB" || exit 1
    build "the page as mended" && { play mended e2e/zz-lab-board.spec.ts "$CASE" 12; play after e2e/zz-lab-board-shown.spec.ts "$CASE" 1; play after e2e/zz-lab-board-opened.spec.ts "$CASE" 1; }
    plant "$STYLE" "$RULE" ""
    build "the page as it was" && { play as-it-was e2e/zz-lab-board.spec.ts "$CASE" 3; play before e2e/zz-lab-board-shown.spec.ts "$CASE" 1; play before e2e/zz-lab-board-opened.spec.ts "$CASE" 1; }; cp "$OUT/style.now" "$STYLE"
    plant "$STYLE" "$RULE" "${RULE/relative/fixed}"
    build "the header fixed over everything" && play fixed e2e/zz-lab-board.spec.ts "$CASE" 3; cp "$OUT/style.now" "$STYLE"
    plant "$STYLE" '    position: sticky;
    top: 0;
    z-index: 5;' '    position: sticky;
    top: -40px;
    z-index: 5;'
    build "the card sticks 40 px too high" && play too-high e2e/zz-lab-board.spec.ts "$CASE" 3; cp "$OUT/style.now" "$STYLE"
    ls "$OUT/shots" | sed 's/^/LAB picture /' ;;
  browser-measure)
    # The reviewer's questions: a request with no booking, opened from the card and from a link; the header's menus; what the rule costs.
    node "$LAB/make-specs.mjs" "$WEB" || exit 1
    build "the page as mended" && { play after e2e/zz-lab-board-opened.spec.ts "$CASE" 1; play after e2e/zz-lab-board-address.spec.ts "$CASE" 1; }
    plant "$STYLE" "$RULE" ""
    sed -i 's/^    expect(covered, "where the next action is out of sight or under something").toEqual(\[\]);$/    void covered;/' "$WEB"/e2e/zz-lab-board-opened.spec.ts "$WEB"/e2e/zz-lab-board-address.spec.ts
    build "the page as it was" && { play before e2e/zz-lab-board-opened.spec.ts "$CASE" 1; play before e2e/zz-lab-board-address.spec.ts "$CASE" 1; }; cp "$OUT/style.now" "$STYLE" ;;
  browser-engines-and-checks)
    # Safari's engine and Firefox's, with Playwright's own builds of them: the page as mended and as it was, in the sizes of two phones.
    ( cd "$WEB" && pnpm exec playwright install --with-deps webkit firefox > "$OUT/engines.log" 2>&1 ); echo "LAB engines: $? after $(minutes) min"
    node "$LAB/make-specs.mjs" "$WEB" || exit 1
    cat > "$WEB/zz-lab.config.ts" <<'CONFIG'
import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.js";
export default defineConfig({ ...base, projects: [
  { name: "webkit", use: { ...devices["Desktop Safari"], timezoneId: "Europe/London" } },
  { name: "firefox", use: { ...devices["Desktop Firefox"], timezoneId: "Europe/London" } },
] });
CONFIG
    engine() { PORT=$((PORT + 1)); local log="$OUT/engine-$PORT.log"; ( cd "$WEB"; LAB_NAME=$1-$2 E2E_PORT=$PORT timeout 400 xvfb-run --auto-servernum pnpm exec playwright test -c zz-lab.config.ts e2e/zz-lab-board-shown.spec.ts -g "$CASE" --project="$2" --retries=0 --workers=1 --update-snapshots=none --reporter=list > "$log" 2>&1 ); local code=$?
      echo "LAB $1 in $2: $code after $(minutes) min: $(plain "$log" | grep -aE '^ +[0-9]+ (passed|failed|flaky|skipped|did not run)' | tr -s ' \n' ' ')"
      plain "$log" | grep -aE '^ *LABB |^ *(Error|TimeoutError)|^ *> [0-9]+ \|' | sed 's/^ *//' | head -24 | cut -c1-330 | sed 's/^/LAB   /'; }
    build "the page as mended" && { engine after webkit; engine after firefox; }
    plant "$STYLE" "$RULE" ""
    build "the page as it was" && { engine before webkit; engine before firefox; }; cp "$OUT/style.now" "$STYLE"; rm -f "$WEB/zz-lab.config.ts" "$WEB"/e2e/zz-lab-*.spec.ts; joined ;;
  browser-picture)
    # The picture for the owner, at a phone's own sharpness: the page as it was and as mended, at the same place.
    node "$LAB/make-specs.mjs" "$WEB" || exit 1
    cat > "$WEB/zz-lab.config.ts" <<'CONFIG'
import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.js";
export default defineConfig({ ...base, projects: [{ name: "sharp", use: { ...devices["Desktop Chrome"], deviceScaleFactor: 3, timezoneId: "Europe/London" } }] });
CONFIG
    picture() { PORT=$((PORT + 1)); local log="$OUT/picture-$1.log"; ( cd "$WEB"; LAB_NAME=sharp-$1 E2E_PORT=$PORT timeout 400 xvfb-run --auto-servernum pnpm exec playwright test -c zz-lab.config.ts e2e/zz-lab-board-shown.spec.ts -g "$CASE" --retries=0 --workers=1 --update-snapshots=none --reporter=list > "$log" 2>&1 ); echo "LAB picture $1: $? after $(minutes) min"; plain "$log" | grep -aE '^ *LABB ' | head -4 | cut -c1-260 | sed 's/^/LAB   /'; }
    build "the page as mended" && picture after
    plant "$STYLE" "$RULE" ""
    build "the page as it was" && picture before; cp "$OUT/style.now" "$STYLE" ;;
  browser-board-all)
    build "the page as mended" && { play all-day-board e2e/day-board.spec.ts "" 2; play in-place e2e/day-board-rooms-in-place.spec.ts "" 2; play the-night e2e/close-the-night.spec.ts "" 1; play write-down e2e/write-down.spec.ts "" 1; play living-slot e2e/living-timetable-slot.spec.ts "" 1
      play staff-shell e2e/staff-shell.spec.ts "" 1; play hallkeeper e2e/hallkeeper.spec.ts "" 1; play header-menus e2e/button-action-audit.spec.ts "header menus|event-day" 1; play audit e2e/accessibility-route-audit.spec.ts "" 1; } ;;
  *) echo "LAB no such part: $PART"; exit 1 ;;
esac
echo "LAB done after $(minutes) min"; exit $bad
