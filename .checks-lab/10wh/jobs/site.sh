#!/usr/bin/env bash
# The front door built from this version, on a slow line of its own: as it is; with lighter type and photograph; with its words standing in the page; with both. Then a line that goes dead and comes back.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
nproc; free -m | sed -n 2p
git -C "$TENX_TREE" apply "$LAB/pub/standing.patch" || exit 1
(timed chromium_in) & c=$!
timed site_build base || exit 1
wait $c || exit 1
B="$LAB/build"
put() { cp --remove-destination "$LAB/pub/swap/$2" "$(ls "$B/$1"/assets/$3)"; }
for v in fonts light italic standing both; do cp -al "$B/base" "$B/$v"; done
put fonts fn-noSW.woff2 "fraunces-normal-latin-core-*.woff2"
put light fn-noSW.woff2 "fraunces-normal-latin-core-*.woff2"; put italic fi-words.woff2 "fraunces-italic-latin-core-*.woff2"
hero() { mkdir -p "$B/$1/images/venue/ladder"; cp "$LAB/pub/swap/hero.avif" "$B/$1/images/venue/ladder/grand-hall-room-1535.webp"; }
hero light
wire_local || exit 1
declare -A AT=([base]=5660 [light]=5664 [standing]=5668 [both]=5672 [fonts]=5676 [italic]=5680)
serve() { within lab node "$LAB/bench/site.mjs" --dist="$B/$1" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${AT[$1]}" --api=3626 --rtt=0 > "$LAB/logs/site-$1.log" 2>&1 & for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$1.log" && return 0; sleep 0.25; done; cat "$LAB/logs/site-$1.log"; return 1; }
serve base || exit 1
timed within lab node "$LAB/pub/standing.mjs" --from="$B/base" --to="$LAB/results" --url=https://site.localhost:5660/ || exit 1
for v in standing both; do cp --remove-destination "$LAB/results/index.html" "$B/$v/index.html"; done
put both fn-noSW.woff2 "fraunces-normal-latin-core-*.woff2"; hero both
for v in light standing both fonts italic; do serve $v || exit 1; done
ls -la "$B"/{base,standing}/index.html
A="#root:not([data-standing]) .rooms--resolved"
look() { # site device visits go label [more options]
  local v=$1 d=$2 s=$3 n=$4 l=$5; shift 5
  within lab node "$LAB/pub/visit.mjs" --wire "--url=https://site.localhost:${AT[$v]}/" --ready=.rooms__heroName --more=img.rooms__heroPoster "--alive=$A" "--device=$d" --runs=1 "--visits=$s" "--go=$n" "--label=$l" --settle=3000 --limit=60000 "$@" | sed -n 1p | cut -c1-420
}
within lab node "$LAB/pub/shots.mjs" "--out=$LAB/results/shots" base=https://site.localhost:5660/ again=https://site.localhost:5660/ fonts=https://site.localhost:5676/ light=https://site.localhost:5664/ standing=https://site.localhost:5668/ fresh=https://site.localhost:5660/fresh fresh-italic=https://site.localhost:5680/fresh
say "pictures taken"
wire lab $(line_for oldphone | cut -d' ' -f1,2,3,4)
within lab curl -sk -o /dev/null -w 'the line, old phone: connect %{time_connect} tls %{time_appconnect} first byte %{time_starttransfer} total %{time_total} s, %{size_download} bytes\n' --http2 --resolve site.localhost:5660:127.0.0.1 https://site.localhost:5660/images/venue/ladder/grand-hall-room-768.webp
for n in 1 2 3 4 5; do for v in base light standing both; do look $v oldphone first,again $n front-$v; done; done
for n in 1 2 3; do
  look base oldphone first $n front-nofonts '--refuse=*.woff2'; look base oldphone first $n front-nophoto '--refuse=*/grand-hall-room-*' --more=.rooms__heroName; look base oldphone first $n front-neither '--refuse=*.woff2,*/grand-hall-room-*' --more=.rooms__heroName
done
for n in 1 2 3; do for v in base standing both; do left 1080 && look $v oldphone first $n drop-$v --drop=1500,15000,lo "--netem=delay 75ms rate 1.6mbit limit 64"; done; done
fresh() { within lab node "$LAB/pub/visit.mjs" --wire "--url=https://site.localhost:${AT[$1]}/fresh" "--ready=.fr-hero h1" "--more=.fr-hero img" --device=oldphone --runs=1 --visits=first "--go=$2" "--label=fresh-$1" --settle=3500 --limit=60000 | sed -n 1p | cut -c1-420; }
for n in 1 2 3; do for v in base italic; do left 1110 && fresh $v $n; done; done
for d in phone office; do
  wire lab $(line_for $d)
  for n in 1 2 3; do for v in base standing; do left 1150 && look $v $d first,again $n front-$v; done; done
done
say "in all"; node "$LAB/pub/sum.mjs" "$LAB/results"
rm -f "$LAB/results/index.html"
true
