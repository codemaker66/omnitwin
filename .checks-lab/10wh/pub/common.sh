# Four builds on one slow line: "before" the site without the change, "after" the change as committed, and two copies of "after" whose document asks for the same files in another order:
# "sheet" = the style sheet in front of the two big scripts, "all" = also the page's own small files in front of the photograph. The order is the only difference between the three.
source "$LAB/lab.sh"; source "$LAB/pub/wire.sh"
(timed chromium_in) & c=$!
timed second_tree other before.patch || exit 1
(timed site_build after) & a=$!
TENX_TREE="$TREES/other" timed site_build before || exit 1
wait $a && wait $c || exit 1
B="$LAB/build"
for v in sheet all; do cp -al "$B/after" "$B/$v"; rm "$B/$v/index.html"; cp "$B/after/index.html" "$B/$v/index.html"; node "$LAB/pub/first-lines.mjs" "$B/$v/index.html" $v || exit 1; done
wire_local || exit 1
declare -A AT=([before]=5660 [after]=5664 [sheet]=5668 [all]=5672)
for v in before after sheet all; do
  within lab node "$LAB/bench/site.mjs" --dist="$B/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${AT[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$v.log" && break; sleep 0.25; done; grep -q '"ready":true' "$LAB/logs/site-$v.log" || { cat "$LAB/logs/site-$v.log"; exit 1; }
done
visit() { # site device visits go label path ready [more]
  local v=$1 d=$2 s=$3 n=$4 l=$5 p=$6 r=$7; shift 7
  within lab node "$LAB/pub/visit.mjs" --wire "--url=https://site.localhost:${AT[$v]}$p" "--ready=$r" "--device=$d" --runs=1 "--visits=$s" "--go=$n" "--label=$l" --gap=silent --limit=60000 "$@" | grep -v "by kind" | cut -c1-260
}
turns() { case $(($1 % 4)) in 1) echo before after sheet all;; 2) echo all sheet after before;; 3) echo after before all sheet;; 0) echo sheet all before after;; esac; }
# goes <device>: seven goes in turns; each a new browser: the first visit, a second one, and two more on which somebody presses "Log in" and "Ask about a date" as soon as the words can be seen. Each begins on a silent line.
goes() {
  local d=$1 n v; wire lab $(line_for $d)
  for n in 1 2 3 4 5 6 7; do for v in $(turns $n); do left 1290 || { say "NO TIME for $d go $n $v"; continue; }; visit $v $d first,again,login,enquire $n $v / h1.rooms__heroName --more=img.rooms__heroPoster "--alive=#root [data-testid='rooms-home']" --settle=800; done; done; say "the visits: $d"
}
