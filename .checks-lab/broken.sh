#!/usr/bin/env bash
# broken.sh <share> <of> <minutes> : small breaks of the code that stays, asked of the tests as they were and as they are.
# A break that a removed case noticed and that no case notices any more is written down (lost-<share>-<group>.txt).
set -uo pipefail
S=$1; N=$2; MIN=$3; T0=$(date +%s)
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
HEADT=$PWD; HERE=$PWD/.checks-lab; W=$(dirname "$PWD")/broken-places; BEFORE=$W/before; mkdir -p "$W/list" "$LAB_OUT"
say() { echo "$*" | tee -a "$LAB_OUT/share-$S.txt"; }
left() { echo $(( MIN * 60 - ($(date +%s) - T0) )); }
git fetch --quiet --depth=1 origin "$(cat "$HERE/base.txt")" || exit 1
git worktree add --quiet --detach "$BEFORE" FETCH_HEAD || exit 1
( cd "$BEFORE" && pnpm install --frozen-lockfile --prefer-offline > "$LAB_OUT/install-before.log" 2>&1 ) || { tail -5 "$LAB_OUT/install-before.log"; exit 1; }
export BROKEN_DEPS=$HEADT BROKEN_WORKERS=4 NODE_OPTIONS=--max-old-space-size=8192
node "$HERE/bp-plan.mjs" "$BEFORE" "$HEADT" "$W/list" --list || exit 1
node "$HERE/bp-pick.mjs" "$W/list/list.json" "$HERE/skip.txt" "$S" "$N" "$(cat "$HERE/group-size.txt")" "$W" | tee -a "$LAB_OUT/share-$S.txt"
say "ready after $(( $(date +%s) - T0 )) s"
todo=$(ls "$W"/group-*.json | sort -V | sed 's/.*group-//; s/\.json//' | tr '\n' ' ')
for turn in 1 2 3 4 5 6; do
  again=""; n=$(echo $todo | wc -w)
  for g in $todo; do
    f=$W/group-$g.json; O=$W/g$g; mkdir -p "$O"
    [ "$(left)" -lt 200 ] && { again="$again $g"; n=$((n - 1)); continue; }
    if [ ! -f "$O/plan.json" ]; then
      echo '{"workers":4,"fileCap":60,"lGone":true}' > "$O/focus.json"; cp "$f" "$LAB_OUT/group-$S-$g.json"
      BROKEN_LIST=$f node "$HERE/bp-plan.mjs" "$BEFORE" "$HEADT" "$O" > "$LAB_OUT/plan-$S-$g.log" 2>&1 || { say "group $g: the plan failed"; tail -3 "$LAB_OUT/plan-$S-$g.log"; n=$((n - 1)); continue; }
    fi
    m=$(( ($(left) - 45) * 13 / (10 * n * 60) )); most=$(( ($(left) - 45) / 60 )); [ "$m" -lt 3 ] && m=3; [ "$m" -gt "$most" ] && m=$most; n=$((n - 1))
    [ "$m" -lt 2 ] && { again="$again $g"; continue; }
    node "$HERE/bp-round.mjs" "$O" "$m" 150 >> "$LAB_OUT/work-$S-$g.log" 2>&1; end=$(tail -1 "$LAB_OUT/work-$S-$g.log")
    say "turn $turn, group $g: $end, $(( $(date +%s) - T0 )) s"; case "$end" in *done) ;; *) again="$again $g" ;; esac
    for x in lost noticed weak only-too-long round; do [ -f "$O/$x.json" ] && cp "$O/$x.json" "$LAB_OUT/$x-$S-$g.json"; done
    [ -f "$O/lost.json" ] && node "$HERE/bp-lost.mjs" "$O" > "$LAB_OUT/lost-$S-$g.txt" 2>&1
  done
  todo=$again; [ -z "${todo// /}" ] && break; [ "$(left)" -lt 200 ] && break
done
grep -h -E "places that only gone cases" "$LAB_OUT"/work-"$S"-*.log | tee -a "$LAB_OUT/share-$S.txt"
say "not through: ${todo:-none}; ended after $(( $(date +%s) - T0 )) s"
