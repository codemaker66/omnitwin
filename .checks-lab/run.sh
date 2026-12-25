#!/usr/bin/env bash
# T-1092, the sheet that says when its approval is not known, and the three windows whose focus was looked at once.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
BASE=$(tr -d '[:space:]' < "$LAB/base.txt")
git merge-base --is-ancestor "$BASE" HEAD || { echo "LAB wrong base: $BASE is not behind this tree"; exit 1; }
git update-ref refs/remotes/origin/master "$BASE" # check.sh compares with it
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }

if [ "$PART" = checks ]; then
  cd "$WEB"; bad=0
  for list in 1 2; do
    pnpm exec vitest run $(grep . "$LAB/tests-$list.txt") > "$OUT/tests-$list.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
    echo "LAB tests $list: $code after $(minutes) min"; plain "$OUT/tests-$list.log" | grep -E '^ *(FAIL|×|Tests |Test Files |AssertionError|TypeError|Error:)|Unhandled' | sort -u | head -40 | sed 's/^/LAB   /'
  done
  python3 "$LAB/plants.py" "$OUT" || bad=1
  cd "$ROOT"; [ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "LAB a planted fault was left in place"; exit 1; }
  CHECK_SECONDS=$(( 22 * 60 - ($(date +%s) - STARTED) )) bash scripts/check.sh > "$OUT/check.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
  echo "LAB check.sh $code after $(minutes) min"; plain "$OUT/check.log" | grep -E '^(-- |Note|check\.sh| *Tests |  - )' | sed 's/^/LAB   /'
  [ $code = 0 ] || tail -60 "$OUT/check.log" | sed 's/^/LAB   /'
  exit $bad
fi

# --- browser-sheet: CI's own way, without its second and third tries --------------------------------------------------
cd "$WEB"; bad=0
export E2E_WEB_SERVER=built E2E_WARM_UP=1
build() { pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$OUT/build-$1.log" 2>&1; echo "LAB built ($1): exit $? after $(minutes) min"; }
# cases <name> <green | red> <port> <playwright arguments>...
cases() {
  local name=$1 expected=$2 port=$3 code; shift 3
  E2E_PORT=$port timeout 900 xvfb-run --auto-servernum pnpm exec playwright test "$@" --workers 2 --retries 0 --reporter line --max-failures 40 --update-snapshots=none --output "$OUT/art-$name" > "$OUT/$name.log" 2>&1; code=$?
  echo "LAB $name: exit $code after $(minutes) min ($expected expected)"
  plain "$OUT/$name.log" | grep -E '^ *([0-9]+ (passed|failed|flaky|skipped|did not run))|^ +[0-9]+\) |^ *Error:|: the dialog takes the focus|active element should remain|Expected|Received' | awk '!seen[$0]++' | head -40 | cut -c1-260 | sed 's/^/LAB   /'
  if [ "$expected" = green ]; then [ $code = 0 ] || bad=1; else [ $code = 1 ] || bad=1; fi
}
WINDOWS="admin create-venue dialog traps|loadout create and delete dialogs trap"
# The frame that gives a window its focus comes a third of a second late, as on a busy machine: the same case, old and new, against the same app.
late() { { sed -n '1,/^test(/{/^test(/!p}' "$1"; printf 'test.beforeEach(async ({ page }) => { await page.addInitScript(() => { const real = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (run) => String(run).includes("focusFirstNode") ? window.setTimeout(() => { real(run); }, 300) : real(run); }); });\n'; sed -n '/^test(/,$p' "$1"; } > "$2"; }

build after
cases sheet green 4321 e2e/hallkeeper.spec.ts e2e/sspp-hardening.spec.ts e2e/keyboard-focus-performance.spec.ts e2e/guest-list-portraits.spec.ts e2e/button-action-audit.spec.ts e2e/dashboard-state-visual-performance.spec.ts e2e/reviews-desk.spec.ts
git show "$BASE:packages/web/e2e/keyboard-focus-performance.spec.ts" > "$OUT/old-focus.ts"
late "$OUT/old-focus.ts" e2e/late-old.spec.ts; late e2e/keyboard-focus-performance.spec.ts e2e/late-new.spec.ts
cases late-frames-as-it-was red 4322 e2e/late-old.spec.ts -g "$WINDOWS"
cases late-frames-now green 4323 e2e/late-new.spec.ts -g "$WINDOWS"

# The trap no longer gives the focus to the one window that is named, and the page does not tell the paper whether its sheet is approved. Each must be red.
python3 - <<'PY'
def swap(path, old, new):
    raw = open(path, encoding="utf8", newline="").read(); assert raw.count(old) == 1, (path, raw.count(old)); open(path, "w", encoding="utf8", newline="").write(raw.replace(old, new))
swap("src/lib/use-focus-trap.ts", "if (document.contains(el) && !el.contains(document.activeElement)) {", """const box = el.closest("[role=dialog]") ?? el.querySelector("[role=dialog]") ?? el;
      const name = box.getAttribute("aria-label") ?? document.getElementById(box.getAttribute("aria-labelledby") ?? "")?.textContent ?? "";
      if (name !== window.noFocusFor && document.contains(el) && !el.contains(document.activeElement)) {""")
swap("src/pages/HallkeeperPage.tsx", "approved={approval !== null}", "approved={false}")
PY
build planted
never() { { sed -n '1,/^test(/{/^test(/!p}' e2e/keyboard-focus-performance.spec.ts; printf 'test.beforeEach(async ({ page }) => { await page.addInitScript(() => { window.noFocusFor = "%s"; }); });\n' "$1"; sed -n '/^test(/,$p' e2e/keyboard-focus-performance.spec.ts; } > "$2"; }
never "New Venue" e2e/never-1.spec.ts; never "New reference loadout" e2e/never-2.spec.ts; never "Delete Loadout" e2e/never-3.spec.ts
cases no-focus-for-new-venue red 4324 e2e/never-1.spec.ts -g "admin create-venue dialog traps"
cases no-focus-for-create-loadout red 4325 e2e/never-2.spec.ts -g "loadout create and delete dialogs trap"
cases no-focus-for-delete-loadout red 4326 e2e/never-3.spec.ts -g "loadout create and delete dialogs trap"
cases nothing-taken-away green 4327 e2e/keyboard-focus-performance.spec.ts -g "$WINDOWS"
cases paper-doubts-an-approved-sheet red 4328 e2e/hallkeeper.spec.ts -g "renders the approval banner when approval is populated"

# The product as it was, under the new case.
git checkout -q "$BASE" -- src/lib/use-focus-trap.ts src/pages/HallkeeperPage.tsx src/components/hallkeeper/useSheetReviewStatus.ts src/components/hallkeeper/ApprovalBand.tsx src/components/hallkeeper/HallkeeperStatusBanner.tsx
build before
cases the-sheet-as-it-was red 4329 e2e/hallkeeper.spec.ts -g "a rejected sheet says so in a band above its work"
echo "LAB done after $(minutes) min"; exit $bad
