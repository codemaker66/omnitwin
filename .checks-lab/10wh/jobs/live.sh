#!/usr/bin/env bash
# The public pages of the live site, only looked at: an old phone on a weak line, a phone, an office computer; first visit and again; then the same pages with their own code asked for at the start.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
nproc; free -m | sed -n 2p
timed chromium_in || exit 1
wire_world || exit 1
S=https://venviewer.com
wire out 150 1.6 0.6 64
within out curl -s -o /dev/null -w 'the line, old phone: name %{time_namelookup} connect %{time_connect} tls %{time_appconnect} first byte %{time_starttransfer} total %{time_total} s, %{size_download} bytes\n' "$S/images/venue/ladder/grand-hall-room-768.webp" || exit 1
declare -A READY=([front]=".rooms__heroName" [fresh]=".fr-hero h1" [privacy]=".lg-title" [pricing]="#vv-subscriptions-title" [room]="#splat-hold-title" [login]=".auth-page__title")
declare -A PAGE=([front]=/ [fresh]=/fresh [privacy]=/privacy [pricing]=/pricing [room]=/room/grand-hall [login]=/login)
declare -A MORE=([front]="img.rooms__heroPoster" [fresh]=".fr-hero img" [login]="input[name=identifier], .cl-formFieldInput")
look() { # page device visits go [more options]
  local p=$1 d=$2 v=$3 n=$4; shift 4
  within out node "$LAB/pub/visit.mjs" --live --wire --allow=clerk.venviewer.com "--url=$S${PAGE[$p]}" "--ready=${READY[$p]}" ${MORE[$p]:+"--more=${MORE[$p]}"} "--device=$d" --runs=1 "--visits=$v" "--go=$n" --settle=2500 --limit=60000 "--label=$p" "$@" | sed -n 1p | cut -c1-420
}
for n in 1 2 3 4 5; do
  for p in front login fresh privacy pricing room; do look $p oldphone first,again $n; done
  for p in login privacy fresh; do
    [ $n = 1 ] && node "$LAB/pub/ahead.mjs" "$LAB/results/visit-$p-oldphone.1.json" "$LAB/results/ahead-$p.js"
    left 960 && look $p oldphone first $n "--inject=$LAB/results/ahead-$p.js" "--label=$p-ahead"
  done
  left 960 && look login oldphone first $n "--refuse=*/trades-hall-exterior.jpg" --label=login-nophoto
  left 960 && look login oldphone first $n "--refuse=*/trades-hall-exterior.jpg" "--inject=$LAB/results/ahead-login.js" --label=login-both
done
for d in phone office; do
  wire out $(line_for $d)
  for n in 1 2 3; do for p in front login fresh privacy; do left 1110 && look $p $d first,again $n; done; done
done
say "in all"; node "$LAB/pub/sum.mjs" "$LAB/results"
true
