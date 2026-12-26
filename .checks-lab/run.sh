#!/usr/bin/env bash
# The live site, read only, on a phone whose line is narrow in earnest: Chromium's own narrowing gives every file on its way an equal share,
# whatever the browser and the site's host agree on what goes first. How long does a press on About take, both ways?
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); cd "$WEB"; mkdir -p "$OUT/moves"
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
cp "$LAB/proto.mjs" scripts/page-moves/proto.mjs
python3 - <<'PY'
import pathlib
p = pathlib.Path("scripts/page-moves/measure.mjs"); s = p.read_text(); old = '    await devtools.send("Network.emulateNetworkConditions", {'
assert s.count(old) == 1; p.write_text(s.replace(old, '    if (process.env.REAL_LINE !== "1") await devtools.send("Network.emulateNetworkConditions", {'))
PY
DEV=$(ip route show default | awk '{print $5; exit}')
sudo ip netns add phone && sudo ip link add line type veth peer name eth0 netns phone && sudo ip addr add 10.9.0.1/24 dev line && sudo ip link set line up || exit 1
sudo ip -n phone addr add 10.9.0.2/24 dev eth0; sudo ip -n phone link set eth0 up; sudo ip -n phone link set lo up; sudo ip -n phone route add default via 10.9.0.1
sudo sysctl -qw net.ipv4.ip_forward=1
sudo iptables -t nat -A POSTROUTING -s 10.9.0.0/24 -o "$DEV" -j MASQUERADE; sudo iptables -I FORWARD -i line -j ACCEPT; sudo iptables -I FORWARD -o line -j ACCEPT
sudo mkdir -p /etc/netns/phone; echo "nameserver 1.1.1.1" | sudo tee /etc/netns/phone/resolv.conf > /dev/null
sudo ethtool -K line tso off gso off gro off > /dev/null 2>&1; sudo ip netns exec phone ethtool -K eth0 tso off gso off gro off > /dev/null 2>&1
sudo tc qdisc replace dev line root netem delay 30ms rate 9mbit limit 400 && sudo ip netns exec phone tc qdisc replace dev eth0 root netem delay 30ms rate 4500kbit limit 400 || { echo "LAB the line cannot be narrowed"; exit 1; }
inside() { sudo ip netns exec phone sudo -u "$USER" env "PATH=$PATH" "HOME=$HOME" REAL_LINE=1 "$@"; }
FILE=$(inside curl -sS https://venviewer.com/ | grep -oE '/assets/three-webgpu-[A-Za-z0-9_-]+\.js' | head -1)
inside curl -sS -o /dev/null -H 'Accept-Encoding: br' -w 'LAB the line: %{size_download} bytes at %{speed_download} bytes a second (9 Mbit/s are 1125000), connected after %{time_connect} s, http %{http_version}\n' "https://venviewer.com$FILE"
inside node scripts/page-moves/proto.mjs 4 2>&1 | cut -c1-220
for round in 1 2; do for settle in 1500 2000 3000; do for line in real pretended; do
  [ "$(minutes)" -lt 17 ] || continue
  go=(node scripts/page-moves/measure.mjs --live https://venviewer.com --profile phone --moves "home>about" --runs 5 --settle "$settle" --out "$OUT/moves/$line-$settle/before")
  if [ $line = real ]; then inside "${go[@]}"; else "${go[@]}"; fi >> "$OUT/moves-$line-$settle.log" 2>&1
  echo "LAB $line line, $settle ms after the page stood, round $round: $(grep -a 'home>about' "$OUT/moves-$line-$settle.log" | tail -1 | cut -c1-160)"
done; done; done
sudo chown -R "$USER" "$OUT"; echo "LAB done after $(minutes) min"
