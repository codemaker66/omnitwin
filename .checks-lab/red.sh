#!/usr/bin/env bash
# The browser cases of this change, each played with the page's files as they were BEFORE it: every one must fail, and with the files put back both stories must pass.
# Runs on a hosted machine from packages/web; before-* are the earlier files.
B="$PWD/../../.checks-lab/before"; bad=0
play() { E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test "$1" -g "$2" --reporter=list --retries=0 --update-snapshots=none 2>&1 | sed 's/\x1b\[[0-9;]*[A-Za-z]//g' > /tmp/play.txt; grep -E "Error:|^\s+[-+] |[0-9]+ passed|[0-9]+ failed|Timed out" /tmp/play.txt | cut -c1-260 | head -30; grep -qE "[0-9]+ passed" /tmp/play.txt && ! grep -qE "[0-9]+ failed" /tmp/play.txt; }
DESK="keeps a call whose answer was lost"; DIARY="opens on this week with the decisions due"
red() { # name, spec, title, what the failure must speak of, files…
  local name=$1 spec=$2 title=$3 says=$4; shift 4
  for pair in "$@"; do f=${pair%%=*}; old=$(basename "${pair#*=}"); cp "$f" "/tmp/kept-$(basename "$f")"; cp "$B-$old" "$f" || bad=1; cmp -s "$f" "/tmp/kept-$(basename "$f")" && { echo "!! NOT AS BEFORE: $f"; bad=1; }; done
  echo "== before: $name"
  if play "$spec" "$title"; then echo "!! PASSED on the code before it"; bad=1; elif grep -qE "$says" /tmp/play.txt; then echo "red, as it must be"; else echo "!! red for another reason"; bad=1; fi
  for pair in "$@"; do f=${pair%%=*}; cp "/tmp/kept-$(basename "$f")" "$f"; done
}
C=src/components/dashboard; D=src/pages/diary
echo "== with the mend"; play e2e/enquiries-log-call.spec.ts "$DESK" || { echo "!! the desk's story fails"; bad=1; }; play e2e/diary-timetable.spec.ts "$DIARY" || { echo "!! the Diary's story fails"; bad=1; }
red "the desk under the header" e2e/enquiries-log-call.spec.ts "$DESK" "back\.covered" $C/DashboardLayout.css $C/enquiries/CallIntake.css $C/enquiries/EnquiryReplyComposer.css
red "the Diary under the header" e2e/diary-timetable.spec.ts "$DIARY" "back\.covered" $C/DashboardLayout.css
red "the guide's button" e2e/diary-timetable.spec.ts "$DIARY" "toBeInViewport" $D/components/WelcomePanel.tsx $D/diary-board.css
red "a booking under the days" e2e/diary-timetable.spec.ts "$DIARY" "going (down|up)" $D/diary-board.css=lower.css
red "a cell taller than its box" e2e/diary-timetable.spec.ts "$DIARY" "going (down|up)" $D/components/BoardOverview.tsx
git status --short -- src e2e; echo "bad=$bad"; exit $bad
