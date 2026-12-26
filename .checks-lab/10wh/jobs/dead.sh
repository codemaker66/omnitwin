#!/usr/bin/env bash
# The finished change on a line that goes dead, and with a file refused once. Does the page still notice, say so, and come by itself, as it did? Before and after.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!
TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
# One file refused once, in three engines side by side; and a server that never answers for a style sheet.
n=5700; pids=(); for e in chromium firefox webkit; do for v in before after; do node "$LAB/pub/hold.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n > "$LAB/logs/hold-$n.log" 2>&1 & declare "$v=http://localhost:$n"; n=$((n + 1)); done
  sleep 1; (timed timeout 260 node "$LAB/pub/refuse.mjs" --engine=$e --before=$before --after=$after 2>&1) & pids+=($!); done
(WEB="$TENX_TREE/packages/web" timed timeout 150 node "$LAB/pub/css-hangs.mjs" browser) & pids+=($!); wait "${pids[@]}"
wire_local || exit 1
declare -A AT=([before]=5660 [after]=5664)
serve() { within lab node "$LAB/bench/site.mjs" --dist="$LAB/build/$1" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${AT[$1]}" --api=3626 --rtt=0 > "$LAB/logs/site-$1.log" 2>&1 & for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$1.log" && return 0; sleep 0.25; done; cat "$LAB/logs/site-$1.log"; return 1; }
for v in before after; do serve $v || exit 1; done
go() { # site address drop-from for-how-long go label [more]
  local v=$1 at=$2 from=$3 long=$4 n=$5 l=$6; shift 6; local ready=h1.rooms__heroName alive="#root [data-testid='rooms-home']"; [ "$at" = /login ] && { ready=.auth-page__title; alive=.auth-page__title; }
  wire lab $(line_for oldphone)
  within lab node "$LAB/pub/visit.mjs" --wire "--url=https://site.localhost:${AT[$v]}$at" "--ready=$ready" "--alive=$alive" --device=oldphone --runs=1 --visits=first "--go=$n" "--label=$l" --settle=1500 "--drop=$from,$long,lo" "--netem=delay 75ms rate 1.6mbit limit 64" "--after=$LAB/pub/facts.mjs" "$@" > "$LAB/logs/last.txt" 2>&1 || tail -3 "$LAB/logs/last.txt" | cut -c1-300
}
name() { [ "$1" = / ] && echo front || echo login; }
# Dead for good: what does the page say? Then cut at three moments, because nobody can say to the millisecond when the document has come, and back after 15 seconds.
for at in / /login; do for v in before after; do go $v $at 700 900000 1 "$(name $at)-forever-$v" --limit=45000; done; done
for at in / /login; do for from in 600 700 850; do for n in 1 2; do [ "$at$n" = /login2 ] && continue; for v in $([ $n = 1 ] && echo before after || echo after before); do left 1020 && go $v $at $from 15000 $n "$(name $at)-$from-$v" --limit=45000; done; done; done; done
say "one line for each go"; node "$LAB/pub/dead.mjs" "$LAB/results"
true
