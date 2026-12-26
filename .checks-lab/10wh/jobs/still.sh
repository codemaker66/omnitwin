#!/usr/bin/env bash
# One go at a time, so that nothing else runs on the machine, before and after the change. A phone: the opening, four seconds' look, one step. Then a computer with 50 Mbit/s: somebody in a hurry, and somebody who looks for four seconds before each step. Last, if there is time, a phone whose line breaks in the middle of its first large picture.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after; do built $v || exit 1; done
pictures || exit 1
# The order turns from go to go, so that each version comes first as often as the other.
turned() { [ $(( $1 % 2 )) = 0 ] && echo "after before" || echo "before after"; }
{ for go in 1 2 3 4 5 6 7; do for v in $(turned $go); do line $v phone $go "--steps=1 --stay=4000"; done; done
  for go in 1 2 3 4 5 6; do for v in $(turned $go); do line $v office $go --bad=rush; done; [ $go -le 5 ] && for v in $(turned $go); do line $v office $go "--steps=4 --stay=4000"; done; done
  for v in before after; do line $v phone 1 --bad=cut; done; } | timed goes 1 1030
node "$LAB/sum.mjs" "$LAB/results"
# Last: which of its two waits before the drag makes the tour's performance case "looking around" take longer now, the one for the view to stand there or the one for a quiet network? Three times each. Its limits on frame times mean nothing without a graphics card.
if [ $(( $(date +%s) - BEGAN )) -lt 1080 ]; then
cd "$WEB" || exit 1; unset CI; export TWIN_ORBIT_P95_MS=100000 TWIN_HOP_LONG_TASK_MS=100000 TWIN_ORBIT_MAX_SUSTAINED_STALL=100000; node "$LAB/waits.mjs" "$WEB"; mkdir -p "$LAB/results/waits"
for v in after before; do if [ $v = before ]; then twin_of "$BASE_COMMIT"; else twin_of HEAD; fi
  E2E_PORT=5199 PLAYWRIGHT_JSON_OUTPUT_NAME="$LAB/results/waits/$v.txt" timed timeout 100 xvfb-run --auto-servernum npx playwright test twin-performance -g "looking around" --repeat-each=3 --workers=1 --retries=0 --update-snapshots=none --reporter=json > "$LAB/logs/waits-$v.log" 2>&1 || tail -5 "$LAB/logs/waits-$v.log"; done
else echo "left out for time: the waits of looking around"; fi
