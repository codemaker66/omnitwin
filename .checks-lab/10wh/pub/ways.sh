# Today's page and three ways of handing the photograph over, each built and served on one imitated line: before 5660, F 5664, E 5668, G 5672.
browsers_in() { (cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps "$@" > "$LAB/logs/browsers.log" 2>&1) || { tail -5 "$LAB/logs/browsers.log"; return 1; }; }
browsers_in chromium webkit & c=$!
timed second_tree before before.patch || exit 1
(timed site_build F) & a=$!
TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1
own="$TENX_TREE/packages/web/src/lib/front-door-block.ts"
for w in E G; do cp "$LAB/$w.ts" "$own"; timed site_build $w || exit 1; done; cp "$LAB/F.ts" "$own"
wait $c || exit 1
wire_local || exit 1
declare -A AT=([before]=5660 [F]=5664 [E]=5668 [G]=5672)
for v in before F E G; do
  within lab node "$LAB/bench/site.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${AT[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$v.log" && break; sleep 0.25; done; grep -q '"ready":true' "$LAB/logs/site-$v.log" || { cat "$LAB/logs/site-$v.log"; exit 1; }
done
film() { within lab node "$LAB/pub/whole.mjs" --line=$1 --goes=$2 "before=https://site.localhost:5660" "F=https://site.localhost:5664" "E=https://site.localhost:5668" "G=https://site.localhost:5672" "alone=https://site.localhost:5664"; }
