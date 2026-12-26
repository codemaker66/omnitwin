#!/usr/bin/env bash
# 1. When does each engine's own clock begin, against the machine's clock and the server's first request? 2. Chrome and Firefox behind an office's proxy that speaks HTTP/1.1, and over HTTP/2 beside it. 3. The first screen on an old phone's line, filmed, its moments counted from when the visit is begun.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 400 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!; TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null; wire_local || exit 1
declare -A H2=([before]=5760 [after]=5764) P1=([before]=5768 [after]=5772) P2=([before]=5776 [after]=5780); X="--public=$TENX_TREE/packages/web/public --config=$TENX_TREE/packages/web/vercel.json"
mkdir -p "$LAB/bench/cert" && openssl req -x509 -newkey rsa:2048 -nodes -days 9 -subj /CN=tenx -addext "subjectAltName=DNS:*.localhost" -keyout "$LAB/bench/cert/key.pem" -out "$LAB/bench/cert/cert.pem" 2> /dev/null || exit 1
for v in before after; do
  within lab node "$LAB/pub/site.mjs" --dist="$LAB/build/$v" $X --port="${H2[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  within lab node "$LAB/pub/speak.mjs" --dist="$LAB/build/$v" $X --port="${P1[$v]}" --speak=1 > "$LAB/logs/one-$v.log" 2>&1 &
  within lab node "$LAB/pub/speak.mjs" --dist="$LAB/build/$v" $X --port="${P2[$v]}" --speak=2 > "$LAB/logs/two-$v.log" 2>&1 &
done; sleep 3; grep -L '"ready":true' "$LAB"/logs/site-*.log "$LAB"/logs/one-*.log "$LAB"/logs/two-*.log
ask() { wire lab $(line_for $2) && timed within lab node "$LAB/pub/ask.mjs" --engine=$1 --line=$2 --goes=$3 "--as=-$4" "${@:7}" "before=https://site.localhost:$5" "after=https://site.localhost:$6"; }
# 1
ask chromium oldphone 3 clock ${H2[before]} ${H2[after]}; ask chromium phone 3 clock ${H2[before]} ${H2[after]}; ask chromium office 3 clock ${H2[before]} ${H2[after]} --size=desk
ask firefox phone 3 clock ${H2[before]} ${H2[after]}; ask webkit phone 3 clock ${H2[before]} ${H2[after]}
# 3, before 2: the film is asked for first
wire lab $(line_for oldphone); timed within lab node "$LAB/pub/strip.mjs" --line=oldphone --goes=2 --at=300,500,1000,1500,2000,2500,3000,3500,4000,4300,4600,5000,5500,6000,6500,7000 "before=https://site.localhost:${H2[before]}" "after=https://site.localhost:${H2[after]}"
# 2
echo "OFFICE over HTTP/1.1"; ask chromium office 7 http1 ${P1[before]} ${P1[after]} --size=desk
echo "OFFICE over HTTP/2"; ask chromium office 7 http2 ${P2[before]} ${P2[after]} --size=desk
# 4. Safari's engine and that header: the same server with it and without it, on an old phone's line.
for v in before after; do within lab node "$LAB/pub/speak.mjs" --dist="$LAB/build/$v" $X --port=$([ $v = before ] && echo 5784 || echo 5788) --speak=2 --alone=no > "$LAB/logs/alone-$v.log" 2>&1 & done; sleep 2
left 560 && { echo "SAFARI with the header"; ask webkit oldphone 2 with ${P2[before]} ${P2[after]}; }
left 620 && { echo "SAFARI without the header"; ask webkit oldphone 2 without 5784 5788; }
left 700 && { echo "OFFICE over HTTP/1.1, Firefox"; ask firefox office 7 http1 ${P1[before]} ${P1[after]} --size=desk; }
rm -f "$LAB"/results/built-*.html; du -sh "$LAB/results"; true
