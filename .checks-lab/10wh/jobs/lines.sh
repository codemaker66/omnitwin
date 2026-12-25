#!/usr/bin/env bash
# The front door with and without this change, each built whole, turn about on three lines: first visit and again; the line that goes dead for a while, and for good. Then a lighter photograph and lighter type on top.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
nproc; free -m | sed -n 2p
(timed chromium_in) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!
TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a && wait $c || exit 1
B="$LAB/build"
put() { cp --remove-destination "$LAB/pub/swap/$2" "$(ls "$B/$1"/assets/$3)"; }
hero() { mkdir -p "$B/$1/images/venue/ladder"; cp "$LAB/pub/swap/$2" "$B/$1/images/venue/ladder/grand-hall-room-1535.webp"; }
for v in font picture desk; do cp -al "$B/after" "$B/$v"; done
put font fn-noSW.woff2 "fraunces-normal-latin-core-*.woff2"; hero picture hero.avif; hero desk hero-desk.avif
for v in before after; do echo "index.html $v: $(wc -c < "$B/$v/index.html") bytes, $(brotli -c "$B/$v/index.html" 2>/dev/null | wc -c) by brotli, $(gzip -9c "$B/$v/index.html" | wc -c) by gzip"; done
wire_local || exit 1
declare -A AT=([before]=5660 [after]=5664 [font]=5668 [picture]=5672 [desk]=5676)
serve() { within lab node "$LAB/bench/site.mjs" --dist="$B/$1" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${AT[$1]}" --api=3626 --rtt=0 > "$LAB/logs/site-$1.log" 2>&1 & for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$1.log" && return 0; sleep 0.25; done; cat "$LAB/logs/site-$1.log"; return 1; }
for v in before after font picture desk; do serve $v || exit 1; done
look() { # site device visits go label [more options]
  local v=$1 d=$2 s=$3 n=$4 l=$5; shift 5
  within lab node "$LAB/pub/visit.mjs" --wire "--url=https://site.localhost:${AT[$v]}/" --ready=h1.rooms__heroName --more=img.rooms__heroPoster "--alive=#root [data-testid='rooms-home']" "--device=$d" --runs=1 "--visits=$s" "--go=$n" "--label=$l" --settle=3000 --limit=60000 "$@" | sed -n 1p | cut -c1-420
}
turns() { [ $(($1 % 2)) = 1 ] && echo before after || echo after before; }
# The gate first (its rule stands in pub/sum.mjs): seven goes in turns on every device. Whatever does not fit into the time that is left after it falls away from the end.
for d in oldphone phone office; do
  wire lab $(line_for $d); for n in 1 2 3 4 5 6 7; do for v in $(turns $n); do look $v $d first,again $n $v; done; done; say "the seven goes of $d"
done
wire lab $(line_for oldphone)
for n in 1 2 3; do for v in $(turns $n); do left 1050 && look $v oldphone first $n dead15-$v --drop=1500,15000,lo "--netem=delay 75ms rate 1.6mbit limit 64"; done; done
for v in before after; do left 1110 && look $v oldphone first 1 forever-$v --drop=1500,900000,lo "--netem=delay 75ms rate 1.6mbit limit 64" --limit=32000 --shot=yes; wire lab $(line_for oldphone); done
# Another address that is served the same document: the sign-in, on the old phone. Is anything there later than it was?
other() { # site go
  within lab node "$LAB/pub/visit.mjs" --wire "--url=https://site.localhost:${AT[$1]}/login" --ready=.auth-page__title --device=oldphone --runs=1 --visits=first "--go=$2" "--label=login-$1" --settle=500 --limit=60000 | sed -n 1p | cut -c1-420
}
for n in 1 2 3 4 5; do for v in $(turns $n); do left 1190 && other $v $n; done; done; say "the sign-in"
# What the two lighter files would save on top of it.
for n in 1 2 3; do for v in after font picture; do left 1270 && look $v oldphone first $((n + 10)) lighter-$v; done; done
for d in phone office; do
  wire lab $(line_for $d); for n in 1 2 3; do for v in after font $([ $d = phone ] && echo picture || echo desk); do left 1310 && look $v $d first $((n + 10)) lighter-$v; done; done
done
say "in all"; node "$LAB/pub/sum.mjs" "$LAB/results"
true
