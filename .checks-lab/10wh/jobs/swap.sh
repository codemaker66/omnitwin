#!/usr/bin/env bash
# The change's document against today's, with every other file from the live server, over a slowed line; read only. At most 43 page views of the live site: one that is not counted (it brings the files
# to the edge), Chrome on three lines with five goes of two documents, Safari's engine on two lines with three goes of two; there robots.txt is asked for before each visit, to open the connection.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 400 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!; TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
wire_world || exit 1; began=$(date +%s)
IP=$(getent ahostsv4 venviewer.com | awk 'NR == 1 { print $1 }'); [ -n "$IP" ] || { echo "the address was not found"; exit 1; }
# In the room two names can be found and no other; the firewall lets out the site's own address, port 443 of TCP, and nothing else.
printf '127.0.0.1 localhost\n%s venviewer.com\n10.77.0.1 site.test\n' "$IP" | sudo tee /etc/netns/out/hosts > /dev/null; echo "hosts: files" | sudo tee /etc/netns/out/nsswitch.conf > /dev/null; echo "nameserver 127.0.0.1" | sudo tee /etc/netns/out/resolv.conf > /dev/null
sudo iptables -I FORWARD -i vout -j REJECT; sudo iptables -I FORWARD -i vout -d "$IP" -p tcp --dport 443 -j ACCEPT
within out getent hosts github.com && { echo "another name was found: stopping"; exit 1; }
within out timeout 4 bash -c 'exec 3<> /dev/tcp/1.1.1.1/443' 2> /dev/null && { echo "another address was reached: stopping"; exit 1; }
mkdir -p "$LAB/bench/cert" && openssl req -x509 -newkey rsa:2048 -nodes -days 9 -subj /CN=tenx -addext "subjectAltName=DNS:site.test" -keyout "$LAB/bench/cert/key.pem" -out "$LAB/bench/cert/cert.pem" 2> /dev/null || exit 1
node "$LAB/pub/site.mjs" --dist="$LAB/build/before" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --host=10.77.0.1 --port=5760 --api=3626 --rtt=0 > "$LAB/logs/site.log" 2>&1 &
sleep 3
node "$LAB/pub/site.mjs" --dist="$LAB/build/after" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --host=10.77.0.1 --port=5761 --api=3626 --rtt=0 > "$LAB/logs/site-after.log" 2>&1 &
sleep 3; grep -L '"ready":true' "$LAB/logs/site.log" "$LAB/logs/site-after.log"
visit() { within out timeout 120 node "$LAB/pub/swap.mjs" --engine=$1 --line=$2 --as=$3 --go=$4 --site=$5 --ip=$6 --change="$LAB/build/after/index.html" ${7:+--called=$7} || echo "visit | $1 $2 $3 $4 | stopped"; }
# The rehearsal, on our own server with today's build: a tool that does not work must not spend a visit to the live site.
right() { node -e 'const fs = require("fs"); for (const f of process.argv.slice(1)) { const r = JSON.parse(fs.readFileSync(f, "utf8")); const why = r.failed ?? (r.unfinished ? "not finished" : r.seen.words === null || r.seen.page === null || r.seen.hall === null ? "a time is missing" : r.document === undefined ? "no document was put in place" : r.document.alone.length > 6 ? "too many files without a partner" : r.timing.length < 20 ? "too few files" : null);
  if (why !== null) { console.log("NOT RIGHT " + f.split("/").pop() + ": " + why); process.exit(1); } }' "$@"; }
for line in phone office; do wire out $(line_for $line); for v in A B; do visit chromium $line $v 0 https://site.test:5760 10.77.0.1; [ $line = phone ] && visit webkit $line $v 0 https://site.test:5760 10.77.0.1; done; done
right "$LAB"/results/swap-*-0.json || { echo "the tool is not right: no visit to the live site"; exit 1; }
node -e 'const fs = require("fs"), at = (v, e) => JSON.parse(fs.readFileSync(process.argv[1] + `/swap-${e}-phone-${v}-0.json`, "utf8")).seen; for (const e of ["chromium", "webkit"]) { const a = at("A", e), b = at("B", e); if (!(b.words < a.words - 100)) { console.log(`NOT RIGHT: B does not bring its own words in ${e}: ${JSON.stringify([a, b])}`); process.exit(1); } }' "$LAB/results" || exit 1
mkdir -p "$LAB/results/rehearsal" && mv "$LAB"/results/swap-*-0.json "$LAB/results/rehearsal/"
wire out $(line_for office); visit chromium office A 0 https://venviewer.com "$IP"; right "$LAB/results/swap-chromium-office-A-0.json" || exit 1
for line in oldphone phone office; do wire out $(line_for $line); for go in 1 2 3 4 5; do for v in $([ $((go % 2)) = 1 ] && echo A B || echo B A); do left 900 && visit chromium $line $v $go https://venviewer.com "$IP"; done; done; done
for line in oldphone phone; do wire out $(line_for $line); for go in 1 2 3; do for v in $([ $((go % 2)) = 1 ] && echo A B || echo B A); do left 960 && visit webkit $line $v $go https://venviewer.com "$IP"; done; done; done
node "$LAB/pub/swap-sum.mjs" "$LAB/results"
# How far does "the change's document with the files of today" stand in for the change? On our own server only: A and B as above, and C = the change's whole build. No visit to the live site.
mkdir -p "$LAB/results/live" "$LAB/results/ours" && mv "$LAB"/results/swap-*.json "$LAB/results/live/"
for line in oldphone phone office; do wire out $(line_for $line); for go in 1 2 3; do for v in $([ $((go % 2)) = 1 ] && echo A B C || echo C B A); do left 840 || continue; [ $v = C ] && visit chromium $line A $go https://site.test:5761 10.77.0.1 C || visit chromium $line $v $go https://site.test:5760 10.77.0.1; done; done; done
mv "$LAB"/results/swap-*.json "$LAB/results/ours/" && node "$LAB/pub/swap-sum.mjs" "$LAB/results/ours" "OUR OWN SERVER"; du -sh "$LAB/results"; true
