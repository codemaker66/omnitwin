#!/usr/bin/env bash
# T-1080: does each piece earn its place? Builds that differ by one piece, timed turn about on one machine on a line that is narrow in earnest,
# with the timing tool that puts no listener of its own on the page.
# browser-picture: as it was (base), as it is (tree), as it is but the next page's photograph asked for through a new import() (later).
# browser-word: as it is (tree), as it is but the word in About's headline goes on breathing after a press (breathes).
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); mkdir -p "$OUT/moves" "$ROOT/lab-dist"
BASE=$(tr -d '[:space:]' < "$LAB/base.txt"); minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
python3 - "$WEB/scripts/page-moves/measure.mjs" <<'PY' || exit 1
import pathlib, sys
p = pathlib.Path(sys.argv[1]); s = p.read_text()
def put(old, new):
    global s
    assert s.count(old) == 1, old; s = s.replace(old, new)
put('    await devtools.send("Network.emulateNetworkConditions", {', '    if (process.env.REAL_LINE !== "1") await devtools.send("Network.emulateNetworkConditions", {')
put('server?.setNet({ rtt: profile.rtt - added,', 'server?.setNet({ rtt: process.env.REAL_LINE === "1" ? 0 : profile.rtt - added,')
p.write_text(s)
PY
build() { # <folder of the web package> <name>
  (cd "$1" && VITE_CLERK_PUBLISHABLE_KEY="pk_live_""localbuildcheck" VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48444 pnpm exec vite build --outDir "$ROOT/lab-dist/$2" --emptyOutDir) > "$OUT/build-$2.log" 2>&1
  echo "LAB built $2: $(ls "$ROOT/lab-dist/$2/assets" 2>/dev/null | wc -l) files after $(minutes) min"
}
change() { python3 - "$@" <<'PY' || exit 1
import pathlib, sys
p = pathlib.Path(sys.argv[1]); s = p.read_text()
for old, new in zip(sys.argv[2::2], sys.argv[3::2]):
    assert s.count(old) == 1, old; s = s.replace(old, new)
p.write_text(s)
PY
}
build "$WEB" tree
case $PART in
  browser-picture)
    SIDES="base tree later"; MOVES="home>about,about>rooms"; RUNS=6
    change "$WEB/src/lib/lazy-with-preload.ts" 'brought: (): M | null => here,' 'brought: (): M | null => null,' 'bring: request,' 'bring: load,'; build "$WEB" later
    git worktree add -q "$ROOT/../before" "$BASE"
    (cd "$ROOT/../before" && pnpm install --frozen-lockfile --prefer-offline && pnpm --filter @omnitwin/types build) > "$OUT/before-install.log" 2>&1
    build "$ROOT/../before/packages/web" base ;;
  browser-word)
    SIDES="tree breathes"; MOVES="about>rooms,about>login"; RUNS=8
    change "$WEB/src/pages/fresh/fresh.css" 'animation-play-state: paused;' 'animation-play-state: running;'; build "$WEB" breathes ;;
esac
sudo ip netns add phone || { echo "LAB no network of its own"; exit 1; }
sudo ip netns exec phone sysctl -qw net.ipv6.conf.all.disable_ipv6=1 net.ipv6.conf.default.disable_ipv6=1 net.ipv6.conf.lo.disable_ipv6=1
sudo ip -n phone link set lo mtu 1500 up; sudo ip netns exec phone ethtool -K lo tso off gso off gro off > /dev/null 2>&1
inside() { sudo ip netns exec phone sudo -u "$USER" env "PATH=$PATH" "HOME=$HOME" REAL_LINE=1 "$@"; }
sudo ip netns exec phone tc qdisc replace dev lo root netem delay 30ms rate 9mbit limit 400 || { echo "LAB the line cannot be narrowed"; exit 1; }
cd "$WEB"
for round in 1 2; do
  for b in $([ $round = 1 ] && echo "$SIDES" || echo "$SIDES" | tr ' ' '\n' | tac | tr '\n' ' '); do
    [ "$(minutes)" -lt 18 ] || { echo "LAB no time left for round $round $b"; continue; }
    inside timeout 420 node scripts/page-moves/measure.mjs --dist "$ROOT/lab-dist/$b" --profile phone --moves "$MOVES" --runs $RUNS --settle 1500 --pictures --out "$OUT/moves/$b" >> "$OUT/moves-$b.log" 2>&1
    echo "LAB $round $b: exit $? after $(minutes) min"
  done
done
sudo chown -R "$USER" "$OUT"
node "$LAB/many.mjs" "$OUT/moves" $SIDES | sed 's/^/LAB /'
rm -rf "$ROOT/lab-dist"; echo "LAB done after $(minutes) min"
