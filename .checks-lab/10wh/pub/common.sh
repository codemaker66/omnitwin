# Both builds, served side by side on one line: before 5660, after 5664.
(timed chromium_in) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!
TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a && wait $c || exit 1
B="$LAB/build"
wire_local || exit 1
declare -A AT=([before]=5660 [after]=5664)
for v in before after; do
  within lab node "$LAB/bench/site.mjs" --dist="$B/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${AT[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$v.log" && break; sleep 0.25; done; grep -q '"ready":true' "$LAB/logs/site-$v.log" || { cat "$LAB/logs/site-$v.log"; exit 1; }
done
look() { # site device visits go label [more options]
  local v=$1 d=$2 s=$3 n=$4 l=$5; shift 5
  within lab node "$LAB/pub/visit.mjs" --wire "--url=https://site.localhost:${AT[$v]}/" --ready=h1.rooms__heroName --more=img.rooms__heroPoster "--alive=#root [data-testid='rooms-home']" "--device=$d" --runs=1 "--visits=$s" "--go=$n" "--label=$l" --settle=3000 --limit=60000 "$@" | grep -v "by kind" | cut -c1-520
}
turns() { [ $(($1 % 2)) = 1 ] && echo "$2" "$3" || echo "$3" "$2"; }
