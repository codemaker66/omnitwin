#!/usr/bin/env bash
# The live site, read only, on a phone whose line is narrow in earnest (9 Mbit/s, 30 ms each way, a deep queue): what the planner's files do to a
# press on About, by the way they are asked for. Only the browser's own copy of the page is changed (policy.js).
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); cd "$WEB"; mkdir -p "$OUT/moves"
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
cp "$LAB/fill.mjs" "$LAB/weigh.mjs" scripts/page-moves/
python3 - <<'PY'
import pathlib
p = pathlib.Path("scripts/page-moves/measure.mjs"); s = p.read_text()
def put(old, new):
    global s
    assert s.count(old) == 1, old; s = s.replace(old, new)
put('    await devtools.send("Network.emulateNetworkConditions", {', '    if (process.env.REAL_LINE !== "1") await devtools.send("Network.emulateNetworkConditions", {')
put('  await page.addInitScript({ content: recorder });\n', '  await page.addInitScript({ content: recorder });\n  if (process.env.INIT) await page.addInitScript({ path: process.env.INIT });\n')
p.write_text(s)
PY
node scripts/page-moves/weigh.mjs "$OUT/weights.json" || exit 1
POLICIES="as-is none all+stop four+stop w100+stop w200+stop w100+stop+photo all+stop+photo"
python3 - "$LAB/policy.js" "$OUT/weights.json" "$OUT" $POLICIES <<'PY'
import sys
t = open(sys.argv[1]).read(); w = open(sys.argv[2]).read()
for p in sys.argv[4:]: open(f"{sys.argv[3]}/init-{p.replace('+','-')}.js", "w").write(t.replace("@POLICY@", p).replace("@WEIGHTS@", w))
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
times() { # <settle> <policy> <round>
  local settle=$1 policy=$2 file=${2//+/-}
  inside "INIT=$OUT/init-$file.js" node scripts/page-moves/measure.mjs --live https://venviewer.com --profile phone --moves "home>about" --runs 5 --settle "$settle" --out "$OUT/moves/$file-$settle" >> "$OUT/moves-$file-$settle.log" 2>&1
  echo "LAB $settle ms, $(printf '%-16s' "$policy") round $3: $(grep -a 'home>about' "$OUT/moves-$file-$settle.log" | tail -1 | cut -c1-160)"
}
for policy in $POLICIES; do times 1500 "$policy" 1; done
for policy in as-is all+stop four+stop w100+stop w200+stop; do [ "$(minutes)" -lt 17 ] || continue
  echo "LAB all of them, $(printf '%-10s' "$policy"): $(inside "WEIGHTS=$OUT/weights.json" node scripts/page-moves/fill.mjs "$OUT/init-${policy//+/-}.js" 3 2>&1 | tail -1 | cut -c1-200)"; done
for policy in $POLICIES; do [ "$(minutes)" -lt 18 ] || continue; times 2000 "$policy" 1; done
sudo chown -R "$USER" "$OUT"; echo "LAB done after $(minutes) min"
