#!/usr/bin/env bash
# The finished change in three engines: in which order the server hears of the files of "/", how often and when, and what each engine asks for at ten addresses.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!
TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
# Every built document: what stands in its head, in order. The sheets are named first in each that index.html is copied to.
for v in before after; do for f in $(cd "$LAB/build/$v" && find . -name '*.html' | sort); do
  node -e 'const h = require("fs").readFileSync(process.argv[1], "utf8"); const l = [...h.matchAll(/<link rel="(preload" as="style|stylesheet|modulepreload)"[^>]*href="([^"]+)"|<script type="module"[^>]*src="([^"]+)"|(var modules = )|(heroPreload = )|<meta name="(venviewer-release)"|<(template) id/gu)].map((m) => m[4] ? "[the page]" : m[5] ? "[the photograph]" : m[6] ?? (m[7] ? "[the first screen]" : `${m[3] ? "entry" : m[1].slice(0, 3) === "pre" ? "sheet named" : m[1] === "stylesheet" ? "sheet" : "with it"} ${(m[2] ?? m[3]).split("/").pop()}`)); console.log(`document | ${process.argv[2]} | ${h.length} letters | ${l.join(", ")}`)' "$LAB/build/$v/$f" "$v $f"; done; done
(cd "$LAB/build" && for v in before after; do ls -l $v/assets | awk -v v=$v '$9 ~ /^(index|app-shared|zod|react-vendor|RoomsHomePage)-/ { print "file | " v " | " $9 " " $5 }'; done)
n=5700; declare -A AT
for e in firefox chromium webkit; do for v in before after; do
  node "$LAB/pub/hold.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n > "$LAB/logs/hold-$n.log" 2>&1 & AT[$e-$v]=http://localhost:$n; n=$((n + 1))
done; done; sleep 1
echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null; wire_local || exit 1
declare -A H2=([before]=5760 [after]=5764)
for v in before after; do
  within lab node "$LAB/pub/site.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${H2[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$v.log" && break; sleep 0.25; done; grep -q '"ready":true' "$LAB/logs/site-$v.log" || { cat "$LAB/logs/site-$v.log"; exit 1; }
done
ask() { wire lab $(line_for $2) && timed within lab node "$LAB/pub/ask.mjs" --engine=$1 --goes=5 --line=$2 "${@:3}" "before=https://site.localhost:${H2[before]}" "after=https://site.localhost:${H2[after]}"; }
# Safari's engine at its second visit too: the page goes through keepType there every time.
ask chromium phone --trusted=yes; ask firefox phone; ask webkit phone --visits=2; ask webkit oldphone --visits=2; ask chromium oldphone --trusted=yes
pids=(); for e in firefox chromium webkit; do timed node "$LAB/pub/elsewhere.mjs" --engine=$e "--before=${AT[$e-before]}" "--after=${AT[$e-after]}" 2>&1 & pids+=($!); done; wait "${pids[@]}"
du -sh "$LAB/results"; true
