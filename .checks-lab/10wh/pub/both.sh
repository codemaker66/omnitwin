# What both jobs of this round share: the made-up venue, the API and the site on this machine, the links, and a slow line between them and the browser.
source "$LAB/pub/wire.sh"
nproc; free -m | sed -n 2p
S=https://site.localhost:5670 MAP=10.77.0.1
prepare() {
  (timed chromium_in) & local c=$!
  (timed site_build base > "$LAB/logs/build.log" 2>&1) & local b=$!
  timed db_up || return 1; timed small || return 1; timed fill tenx_busy 0.1 || return 1
  stack tenx_busy 3627 --delay=11 --connect=90 --prod-pool || return 1
  timed node "$LAB/pub/make.mjs" --db=tenx_busy --port=3627 || { tail -5 "$LAB/logs/stack-3627.log"; return 1; }
  wait $c || return 1; wait $b || { tail -20 "$LAB/logs/build.log"; return 1; }
  site base 5670 3627 0 || return 1
  wire_world && wire_home 5670 5671 || return 1
  wire out $(line_for oldphone)
  within out curl -sk -o /dev/null -w 'the line, old phone: connect %{time_connect} tls %{time_appconnect} first byte %{time_starttransfer} total %{time_total} s, %{size_download} bytes\n' --http2 --resolve "site.localhost:5670:$MAP" "$S/images/venue/ladder/grand-hall-room-768.webp"
}
at() { node -p "JSON.parse(require('fs').readFileSync('$LAB/results/links.json','utf8')).links['$1'] ?? ''"; }
who() { node -p "JSON.stringify(JSON.parse(require('fs').readFileSync('$LAB/results/links.json','utf8')).who)"; }
declare -A READY=([proposal]=".pd-sheet:not(.pd-state) .pd-title" [plan]=".plan-view__title--room" [supplier]=".supplier-pass__title" [client-home]=".client-home__cta, .client-home__row" [client-event]=".client-event-phases, .client-event-layouts")
declare -A MORE=([plan]="[data-testid=plan-view-drawing]")
WAITING='waiting=.pd-state [role=status], .plan-view__waiting, .supplier-pass [role=status], .client-event-page [role=status];;frame=.pd-page, .plan-view, .supplier-pass, .client-home, .client-event-page'
# look <link> <device> <visits> <go> <label> [more options]
look() {
  [ -n "$(at "$1")" ] || { echo "NO LINK for $1, not timed"; return 1; }
  local l=$1 d=$2 v=$3 n=$4 label=$5 kind; shift 5; kind=$l; [[ $l == proposal* ]] && kind=proposal; [[ $l == plan-* ]] && kind=plan
  local signed=(); [[ $l == client-* ]] && signed=("--user=$(who)")
  within out node "$LAB/pub/visit.mjs" --wire "--map=$MAP" "--url=$S$(at "$l")" "--ready=${READY[$kind]}" ${MORE[$kind]:+"--more=${MORE[$kind]}"} "--also=$WAITING" "--device=$d" --runs=1 "--visits=$v" "--go=$n" --settle=3000 --limit=60000 "--label=$label" "${signed[@]}" "$@" | cut -c1-440
}
cover() {
  [ -n "$(at "$1")" ] || { echo "NO LINK for $1, not looked at"; return 1; }
  local l=$1 kind=$1; [[ $l == proposal* ]] && kind=proposal; [[ $l == plan-* ]] && kind=plan
  local signed=(); [[ $l == client-* ]] && signed=("--user=$(who)")
  within out node "$LAB/pub/cover.mjs" "--map=$MAP" "--url=$S$(at "$l")" "--ready=${READY[$kind]}" "--label=$l" "${signed[@]}"
}
wide() { wire out 2 200 100 1000; }
UP="delay 75ms rate 0.6mbit limit 64" DOWN="delay 75ms rate 1.6mbit limit 64"
dropped() { look "$1" oldphone first "$2" "$1-drop$3" "--drop=api,$3,both" "--netem=$DOWN" "--up=$UP" --tell --limit=110000; }
