#!/usr/bin/env bash
# T-1080: the built site before and after, timed turn about on one machine, on a line that is narrow in earnest. The browser and the
# measuring tool's two servers stand in a network of their own, in which every byte waits for its turn and then travels: nothing pretended.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); mkdir -p "$OUT/moves"
BASE=$(tr -d '[:space:]' < "$LAB/base.txt")
git merge-base --is-ancestor "$BASE" HEAD || { echo "LAB wrong base: $BASE is not behind this tree"; exit 1; }
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
cp "$LAB/carried.mjs" "$WEB/scripts/page-moves/"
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
git worktree add -q "$ROOT/../before" "$BASE"
(cd "$ROOT/../before" && pnpm install --frozen-lockfile --prefer-offline > "$OUT/before-install.log" 2>&1 && pnpm --filter @omnitwin/types build >> "$OUT/before-install.log" 2>&1)
build() {
  (cd "$1/packages/web" && VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48444 \
    pnpm exec vite build --outDir "$ROOT/lab-dist/$2" --emptyOutDir) > "$OUT/build-$2.log" 2>&1
}
build "$ROOT/../before" before & build "$ROOT" after & wait
for b in before after; do echo "LAB built $b: $(ls "$ROOT/lab-dist/$b/assets" 2>/dev/null | wc -l) files"; done

sudo ip netns add phone || { echo "LAB no network of its own"; exit 1; }
sudo ip netns exec phone sysctl -qw net.ipv6.conf.all.disable_ipv6=1 net.ipv6.conf.default.disable_ipv6=1 net.ipv6.conf.lo.disable_ipv6=1
sudo ip -n phone link set lo mtu 1500 up; sudo ip netns exec phone ethtool -K lo tso off gso off gro off > /dev/null 2>&1
inside() { sudo ip netns exec phone sudo -u "$USER" env "PATH=$PATH" "HOME=$HOME" REAL_LINE=1 "$@"; }
head -c 3000000 /dev/urandom > /tmp/three.bin; (cd /tmp; inside python3 -m http.server 8099 --bind 127.0.0.1 > /dev/null 2>&1 &); sleep 2
line() { # <Mbit/s> <ms each way>: what the line really brings is said, not only what it was told
  sudo ip netns exec phone tc qdisc replace dev lo root netem delay "$2ms" rate "$1mbit" limit 400 || { echo "LAB the line cannot be narrowed"; exit 1; }
  inside curl -sS -o /dev/null -w "LAB a line of $1 Mbit/s with $2 ms each way: %{speed_download} bytes a second, the first after %{time_starttransfer} s\n" http://127.0.0.1:8099/three.bin
}
line 9 30
echo "LAB ready after $(minutes) min; before is $(git rev-parse --short "$BASE")"
cd "$WEB"
# time_moves <profile> <moves> <runs before> <runs after> <minute after which no new turn starts> <settle ms>...: turn about, twice.
time_moves() {
  local profile=$1 moves=$2 until=$5 settle b; local -A many=([before]=$3 [after]=$4); shift 5
  for round in 1 2; do for settle in "$@"; do
    for b in $([ $round = 1 ] && echo before after || echo after before); do
      [ "$(minutes)" -lt "$until" ] || { echo "LAB no time left for $profile settle $settle round $round $b"; return; }
      inside timeout $(( 23 * 60 - ($(date +%s) - STARTED) )) node scripts/page-moves/measure.mjs --dist "$ROOT/lab-dist/$b" --profile "$profile" --moves "$moves" --runs "${many[$b]}" --settle "$settle" --pictures \
        --out "$OUT/moves/$profile-$settle/$b" >> "$OUT/moves-$profile-$settle-$b.log" 2>&1
    done
  done; done
}
case $PART in
  browser-about)
    time_moves phone "home>about" 4 6 18 1500 2000 3000
    inside timeout 260 node scripts/page-moves/carried.mjs "$ROOT/lab-dist" "$OUT/carried" > "$OUT/carried.log" 2>&1; echo "LAB carried: exit $? after $(minutes) min"; cut -c1-600 "$OUT/carried.log" | sed 's/^/LAB /' ;;
  browser-plan) time_moves phone "home>plan" 4 6 20 1500 2500 4000 ;;
  browser-staff) time_moves phone "desk>diary,desk>dayboard,dayboard>sheet,sheet>dayboard" 4 7 20 1500 ;;
  browser-rest)
    time_moves phone "home>privacy,about>rooms,about>login" 3 5 14 1500
    line 50 10; time_moves desktop "home>login,home>about,about>rooms,desk>diary,desk>dayboard,dayboard>sheet,sheet>dayboard" 2 3 20 1500 ;;
esac
sudo chown -R "$USER" "$OUT"
node "$LAB/table.mjs" "$OUT/moves" | sed 's/^/LAB /'
rm -rf "$ROOT/lab-dist"; echo "LAB done after $(minutes) min"
