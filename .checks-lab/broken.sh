#!/usr/bin/env bash
# broken.sh <share> <of> <minutes> : small breaks of the code that stays, asked of the tests as they were and as they are.
# A break that a removed case noticed and that no case notices any more is written down (lost-<share>-<group>.txt).
# From the environment: SKIP (a file that names the test files left out), GROUP (files in a group), FOCUS (settings of every group, json), or BY_NAME (a file with the groups of every share and their settings); CONSTANTS (most a test file tries); BASE_FILE (another file than base.txt that names the older commit).
# The groups of a share run side by side, each in a process of its own, until each has asked everything or the time is up.
set -uo pipefail
S=$1; N=$2; MIN=$3; T0=$(date +%s)
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
HEADT=$PWD; HERE=$PWD/.checks-lab; W=$(dirname "$PWD")/broken-places; BEFORE=$W/before; mkdir -p "$W/list" "$LAB_OUT"
say() { echo "$*" | tee -a "$LAB_OUT/share-$S.txt"; }
left() { echo $(( MIN * 60 - ($(date +%s) - T0) )); }
git fetch --quiet --depth=1 origin "$(cat "$HERE/${BASE_FILE:-base.txt}")" || exit 1
git worktree add --quiet --detach "$BEFORE" FETCH_HEAD || exit 1
( cd "$BEFORE" && pnpm install --frozen-lockfile --prefer-offline > "$LAB_OUT/install-before.log" 2>&1 ) || { tail -5 "$LAB_OUT/install-before.log"; exit 1; }
export BROKEN_DEPS=$HEADT BROKEN_WORKERS=1 NODE_OPTIONS=--max-old-space-size=8192
if [ -n "${BY_NAME:-}" ]; then node "$HERE/bp-named.mjs" "$HERE/$BY_NAME" "$S" "$W" > "$W/dealt.txt" || exit 1
else
  node "$HERE/bp-plan.mjs" "$BEFORE" "$HEADT" "$W/list" --list || exit 1
  node "$HERE/bp-pick.mjs" "$W/list/list.json" "$HERE/$SKIP" "$S" "$N" "$GROUP" "$W" > "$W/dealt.txt" || exit 1
fi
say "$(cat "$W/dealt.txt")"
say "ready after $(( $(date +%s) - T0 )) s"
( node "$HERE/bp-mem.mjs" "$LAB_OUT/memory-$S.txt" < /dev/null > /dev/null 2>&1 & echo $! > "$W/memory.pid" ) # not a job of this shell: "wait" does not wait for it
for f in $(ls "$W"/group-*.json | sort -V); do
  g=$(basename "$f" .json); g=${g#group-}; O=$W/g$g; mkdir -p "$O"; [ -f "$O/focus.json" ] || echo "$FOCUS" > "$O/focus.json"; cp "$f" "$LAB_OUT/group-$S-$g.json"; cp "$O/focus.json" "$LAB_OUT/focus-$S-$g.json"
  while [ "$(jobs -rp | wc -l)" -ge "${PLANS:-1}" ]; do sleep 1; done # PLANS: so many groups are planned side by side
  ( BROKEN_LIST=$f node "$HERE/bp-plan.mjs" "$BEFORE" "$HEADT" "$O" > "$LAB_OUT/plan-$S-$g.log" 2>&1 || { say "group $g: THE PLAN FAILED"; tail -3 "$LAB_OUT/plan-$S-$g.log"; rm "$f"; } ) &
done
wait
say "planned after $(( $(date +%s) - T0 )) s"
for f in $(ls "$W"/group-*.json | sort -V); do
  g=$(basename "$f" .json); g=${g#group-}; while [ "$(jobs -rp | wc -l)" -ge "${ATONCE:-99}" ]; do sleep 2; done # ATONCE: so many groups side by side at most
  ( O=$W/g$g; export BROKEN_CACHE="-$g"; turn=0
    while [ "$(left)" -ge 200 ] && [ "$turn" -lt 20 ]; do
      turn=$((turn + 1)); node "$HERE/bp-round.mjs" "$O" "$(( ($(left) - 60) / 60 ))" "${CONSTANTS:-1000}" >> "$LAB_OUT/work-$S-$g.log" 2>&1; end=$(tail -1 "$LAB_OUT/work-$S-$g.log")
      say "turn $turn, group $g: $end, $(( $(date +%s) - T0 )) s"
      for x in lost noticed weak only-too-long round dumb cost doubts again; do [ -f "$O/$x.json" ] && cp "$O/$x.json" "$LAB_OUT/$x-$S-$g.json"; done
      [ -f "$O/head/killed-h.json" ] && cp "$O/head/killed-h.json" "$LAB_OUT/who-$S-$g.json"; [ -f "$O/held-head.json" ] && cp "$O/held-head.json" "$LAB_OUT/who-loading-$S-$g.json"
      for l in "$O"/base/log-*.txt "$O"/head/log-*.txt; do [ -f "$l" ] && grep -q "Unhandled Error" "$l" && { echo "== turn $turn, $(basename "$l")"; sed 's/\x1b\[[0-9;]*m//g' "$l" | grep -A 14 "Unhandled Error" | head -40; }; done > "$LAB_OUT/errors-$S-$g.txt" 2>/dev/null || true # why a process of the runner ended by itself
      [ -f "$O/lost.json" ] && node "$HERE/bp-lost.mjs" "$O" > "$LAB_OUT/lost-$S-$g.txt" 2>&1
      case "$end" in *" done"*) break ;; esac
    done ) &
done
wait
kill "$(cat "$W/memory.pid")" 2>/dev/null || true; sleep 1; say "memory: $(tail -1 "$LAB_OUT/memory-$S.txt" 2>/dev/null)"
for f in "$LAB_OUT"/work-"$S"-*.log; do say "$(basename "$f" .log): $(grep -h -E "places that only gone cases|answers asked once more" "$f" | tail -1)"; done
say "ended after $(( $(date +%s) - T0 )) s"
