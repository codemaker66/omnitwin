#!/usr/bin/env bash
# T-1080: two builds of the staff's pages, timed turn about on one machine on a line that is narrow in earnest, and what the browser did in each.
# browser-first: an answer that is here already waits for the second picture (before) or is in the first (after).
# browser-skip: the rooms below a phone's first screen are laid out at once (before) or as they are scrolled to (after).
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); mkdir -p "$OUT/moves" "$ROOT/lab-dist"; cd "$WEB"
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
python3 "$LAB/trace.py" || exit 1
build() {
  VITE_CLERK_PUBLISHABLE_KEY="pk_live_""localbuildcheck" VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48444 pnpm exec vite build --outDir "$ROOT/lab-dist/$1" --emptyOutDir > "$OUT/build-$1.log" 2>&1
  echo "LAB built $1: $(ls "$ROOT/lab-dist/$1/assets" 2>/dev/null | wc -l) files after $(minutes) min"
}
case $PART in
  browser-first)
    build after
    cp "$LAB/was-answers-ahead.ts" src/api/answers-ahead.ts; cp "$LAB/was-useCalendar.ts" src/pages/diary/hooks/useCalendar.ts; build before ;;
  browser-skip)
    build before
    printf '\n.dayboard-room-item { content-visibility: auto; contain-intrinsic-size: auto 190px; }\n' >> src/pages/hallkeeper/day-board.css; build after ;;
esac
sudo ip netns add phone || { echo "LAB no network of its own"; exit 1; }
sudo ip netns exec phone sysctl -qw net.ipv6.conf.all.disable_ipv6=1 net.ipv6.conf.default.disable_ipv6=1 net.ipv6.conf.lo.disable_ipv6=1
sudo ip -n phone link set lo mtu 1500 up; sudo ip netns exec phone ethtool -K lo tso off gso off gro off > /dev/null 2>&1
inside() { sudo ip netns exec phone sudo -u "$USER" env "PATH=$PATH" "HOME=$HOME" REAL_LINE=1 "$@"; }
sudo ip netns exec phone tc qdisc replace dev lo root netem delay 30ms rate 9mbit limit 400 || { echo "LAB the line cannot be narrowed"; exit 1; }
MOVES="desk>dayboard,sheet>dayboard,desk>diary"
for round in 1 2; do
  for b in $([ $round = 1 ] && echo before after || echo after before); do
    [ "$(minutes)" -lt 17 ] || { echo "LAB no time left for round $round $b"; continue; }
    inside timeout 420 node scripts/page-moves/measure.mjs --dist "$ROOT/lab-dist/$b" --profile phone --moves "$MOVES" --runs 6 --settle 1500 --pictures --out "$OUT/moves/phone-1500/$b" >> "$OUT/moves-$b.log" 2>&1
    echo "LAB $round $b: exit $? after $(minutes) min"
  done
done
for b in before after; do
  mkdir -p "$OUT/trace-$b"; sudo chmod 777 "$OUT/trace-$b"
  inside env TRACE_TO="$OUT/trace-$b" timeout 150 node scripts/page-moves/measure.mjs --dist "$ROOT/lab-dist/$b" --profile phone --moves "desk>dayboard,sheet>dayboard" --runs 1 --settle 1500 --out "$OUT/traced/$b" 2>&1 | grep -a traced | cut -c1-300 | sed "s/^/LAB $b /"
done
sudo chown -R "$USER" "$OUT"
node "$LAB/table.mjs" "$OUT/moves" | sed 's/^/LAB /'
for b in before after; do echo "LAB -- $b, step by step"; node "$LAB/steps.mjs" "$OUT/trace-$b" 2>&1 | cut -c1-1900 | sed 's/^/LAB /'; done
gzip -9 "$OUT"/trace-*/*.json; rm -rf "$ROOT/lab-dist"; du -sh "$OUT" | sed 's/^/LAB /'; echo "LAB done after $(minutes) min"
