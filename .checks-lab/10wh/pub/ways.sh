# The finished code (G); the same with both photographs drawn whenever the browser likes (A); and as it was with decode() (F), the control that this film can see a dark hall. On one imitated line: G 5660, A 5664, F 5668.
browsers_in() { (cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps "$@" > "$LAB/logs/browsers.log" 2>&1) || { tail -5 "$LAB/logs/browsers.log"; return 1; }; }
browsers_in chromium webkit & c=$!
timed second_tree A A.patch || exit 1
(timed site_build G) & a=$!
TENX_TREE="$TREES/A" timed site_build A || exit 1
wait $a || exit 1
own="$TENX_TREE/packages/web/src/lib/front-door-block.ts"; cp "$own" "$LAB/G.ts"; cp "$LAB/F.ts" "$own"; timed site_build F || exit 1; cp "$LAB/G.ts" "$own"
wait $c || exit 1
for w in G A F; do echo "BUILT $w: $(grep -o '<img class="rooms__heroPoster"[^>]*>' "$LAB/build/$w/index.html" | grep -o 'decoding="[a-z]*"'), its own $(cat "$LAB/build/$w"/assets/RoomsHomePage-*.js | grep -o 'decoding:"[a-z]*"' | sort | uniq -c | tr -s ' \n' ' '), decode() $(cat "$LAB/build/$w"/assets/RoomsHomePage-*.js | grep -c '\.decode()')"; done
wire_local || exit 1
declare -A AT=([G]=5660 [A]=5664 [F]=5668)
for v in G A F; do
  within lab node "$LAB/bench/site.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${AT[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$v.log" && break; sleep 0.25; done; grep -q '"ready":true' "$LAB/logs/site-$v.log" || { cat "$LAB/logs/site-$v.log"; exit 1; }
done
film() { within lab node "$LAB/pub/whole.mjs" --line=$1 --goes=$2 "G=https://site.localhost:5660" "A=https://site.localhost:5664" "F=https://site.localhost:5668"; }
