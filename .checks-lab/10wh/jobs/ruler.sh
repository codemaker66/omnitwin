#!/usr/bin/env bash
# Which of the two small servers shares a slow line among the files of "/" as the live one does? Today's page on the live site, read only, beside the same build served by both, on one line, in turns.
# Twelve page views of the live site in all: two engines, two lines, three visits each. No second try.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"; began=$(date +%s)
(cd "$TENX_TREE" && timeout 400 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed site_build today || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
wire_world || exit 1
IP=$(getent ahostsv4 venviewer.com | awk 'NR == 1 { print $1 }'); [ -n "$IP" ] || { echo "the address was not found"; exit 1; }
# In the room three names can be found and no other; the firewall lets out the site's own address, port 443 of TCP, and nothing else.
printf '127.0.0.1 localhost\n%s venviewer.com\n10.77.0.1 site.test speak.test\n' "$IP" | sudo tee /etc/netns/out/hosts > /dev/null; echo "hosts: files" | sudo tee /etc/netns/out/nsswitch.conf > /dev/null; echo "nameserver 127.0.0.1" | sudo tee /etc/netns/out/resolv.conf > /dev/null
sudo iptables -I FORWARD -i vout -j REJECT; sudo iptables -I FORWARD -i vout -d "$IP" -p tcp --dport 443 -j ACCEPT
within out getent hosts github.com && { echo "another name was found: stopping"; exit 1; }
within out timeout 4 bash -c 'exec 3<> /dev/tcp/1.1.1.1/443' 2> /dev/null && { echo "another address was reached: stopping"; exit 1; }
mkdir -p "$LAB/bench/cert" && openssl req -x509 -newkey rsa:2048 -nodes -days 9 -subj /CN=tenx -addext "subjectAltName=DNS:site.test,DNS:speak.test" -keyout "$LAB/bench/cert/key.pem" -out "$LAB/bench/cert/cert.pem" 2> /dev/null || exit 1
X="--dist=$LAB/build/today --public=$TENX_TREE/packages/web/public --config=$TENX_TREE/packages/web/vercel.json --host=10.77.0.1"
node "$LAB/pub/site.mjs" $X --port=5760 --api=3626 --rtt=0 > "$LAB/logs/site.log" 2>&1 & node "$LAB/pub/speak.mjs" $X --port=5780 --speak=2 > "$LAB/logs/speak.log" 2>&1 &
sleep 3; grep -L '"ready":true' "$LAB/logs/site.log" "$LAB/logs/speak.log"
visit() { case $3 in live) set -- "$@" https://venviewer.com "$IP";; site) set -- "$@" https://site.test:5760 10.77.0.1;; speak) set -- "$@" https://speak.test:5780 10.77.0.1;; esac
  within out timeout 150 node "$LAB/pub/share.mjs" --engine=$1 --line=$2 --as=$3 --go=$4 --site=$5 --ip=$6 || echo "visit | $1 $2 $3 $4 | stopped"; }
# The small servers first, once each: a tool that does not work must not spend a visit to the live site.
wire out $(line_for phone)
for e in chromium webkit; do visit $e phone site 0; node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); if (r.failed !== undefined || r.seen.page === null || r.seen.hall === null || r.timing.length < 20 || (r.streams !== undefined && r.streams.length < 20)) process.exit(1);' "$LAB/results/share-$e-phone-site-0.json" || { echo "the tool is not right in $e: no visit to the live site"; exit 1; }; done
rm -f "$LAB"/results/share-*-0.json
turn=(live site speak live site)
for line in oldphone phone; do wire out $(line_for $line); for go in 1 2 3; do for e in chromium webkit; do for i in 0 1 2; do left 780 && visit $e $line ${turn[$(((go - 1 + i) % 3))]} $go; done; done; done; done
node "$LAB/pub/share-sum.mjs" "$LAB/results"; du -sh "$LAB/results"; true
