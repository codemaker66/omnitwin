# What both machines of the tour's measuring share. Used after lab.sh.
WEB="$TENX_TREE/packages/web"; PICS="${RUNNER_TEMP:-/tmp}/pictures"; BASE_COMMIT=$(cat "$LAB/base.txt"); BEGAN=$(date +%s)
declare -A PORT=([before]=5811 [after]=5821 [nopriority]=5831 [store]=5841)
sudo sysctl -q -w net.ipv4.tcp_rmem="4096 65536 131072" net.ipv4.tcp_wmem="4096 16384 65536"
sed -i 's|VITE_API_URL: "https://api.localhost:5612"|VITE_API_URL: "https://api.localhost:5612", VITE_TWIN_ASSET_BASE: "https://twin.venviewer.com"|' "$LAB/bench/build-site.mjs"
git -C "$TENX_TREE" fetch -q --depth=1 origin "$BASE_COMMIT"
twin_of() { rm -rf "$WEB/src/twin"; git -C "$TENX_TREE" archive "$1" packages/web/src/twin | tar -x -C "$TENX_TREE"; }
# built <name>: before = the tour of master, after = the finished change, any other = the change with that one switch.
built() {
  if [ "$1" = before ]; then twin_of "$BASE_COMMIT"; else twin_of HEAD; fi
  node "$LAB/variant.mjs" "$WEB" probe || return 1
  case "$1" in before|after) ;; *) node "$LAB/variant.mjs" "$WEB" "$1" || return 1;; esac
  timed site_build "$1" > "$LAB/logs/build-$1.log" 2>&1 || { tail -20 "$LAB/logs/build-$1.log"; return 1; }
  site "$1" "${PORT[$1]}" 1 0 && say "$1 is up"
}
pictures() { timed node "$LAB/pictures.mjs" "$PICS" 12 && { node "$LAB/pictures-host.mjs" "$PICS" 5900 5901 public > "$LAB/logs/pictures.log" 2>&1 & } && sleep 2 && cat "$LAB/logs/pictures.log"; }
# goes <lanes> <seconds after the start of the job when no new go begins> < list, one line of options of walk.mjs for each go
export LAB PORTS="${PORT[*]}"
one_go() { [ "$(date +%s)" -lt "$1" ] || { echo "left out for time: $2"; return 0; }; timeout 420 node "$LAB/walk.mjs" --pics=5900 --lane="${LANE:-0}" $2 || echo "stopped: $2"; }
export -f one_go
goes() { local until=$(( BEGAN + $2 )); xargs -d '\n' -P "$1" --process-slot-var=LANE -I{} bash -c 'one_go "$0" "$1"' "$until" {}; }
line() { echo "--as=$1 --site=${PORT[$1]} --line=$2 --go=$3 ${4:-}"; }
# pairs <seconds after the start of the job when no new pair begins> < list: two goes of the list at a time, begun together, and the next two when both have ended. So each version has the other beside it, at the same moment of its visit.
pairs() { local until=$(( BEGAN + $1 )) a b p q; while IFS= read -r a && IFS= read -r b; do LANE=0 one_go "$until" "$a" < /dev/null & p=$!; LANE=1 one_go "$until" "$b" < /dev/null & q=$!; wait "$p" "$q"; done; }
