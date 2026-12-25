#!/usr/bin/env bash
# First how the public picture host sends: a few visits to the public tour, reading only, on a narrow line, in turns with our own build of the page on the same pictures.
# Then the project's own checks on this change; the box with the tour's messages on a phone, before and after, at five sizes; and the lab's own picture host beside the public one, sending in three ways.
export CHECK_SECONDS=1020
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"; source "$LAB/wire.sh"
failed=0
timed chromium_in || exit 1
for v in before after; do built $v || exit 1; done
pictures || exit 1
visits() {
  wire_world || return 1; sudo ip netns exec out sysctl -q -w net.ipv4.tcp_rmem="4096 131072 6291456"
  node "$LAB/pass-on.mjs" 10.77.0.1:5822 "${PORT[after]}" > "$LAB/logs/pass-on.log" 2>&1 & sleep 1
  local go d at=""
  within out getent ahostsv4 twin.venviewer.com > /dev/null || { echo "the room looks no names up: the addresses are given to it"; at="--at=$(getent ahostsv4 venviewer.com | awk 'NR==1{print $1}'),$(getent ahostsv4 twin.venviewer.com | awk 'NR==1{print $1}')"; }
  for d in oldphone phone; do wire out $(line_for $d); within out curl -s -o /dev/null --max-time 20 -w "$d: a small picture in %{time_total} s, HTTP %{http_version}\n" https://twin.venviewer.com/trades-hall/tiles/scan_045/equirect_512.webp
    for go in 1 2 3; do left 640 || { echo "left out for time: $d $go"; continue; }
      within out timeout 120 node "$LAB/live.mjs" --as=public --line=$d --go=$go $at; sleep 3; within out timeout 120 node "$LAB/live.mjs" --as=change --line=$d --go=$go --site=10.77.0.1:5822 $at; sleep 3; done; done
}
timed visits || echo "THE VISITS did not come about"
twin_of HEAD; git -C "$TENX_TREE" status --short | head -5
timed change_alone || exit 1
timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
for v in before after; do echo "=== the box with the messages, $v"; timed timeout 260 node "$LAB/box.mjs" "${PORT[$v]}" 5900 5901 "$v"; mkdir -p "$LAB/results/$v"; mv "$LAB"/results/box-*.png "$LAB/results/$v/"; done
if left 1080; then
echo "=== the same page before the change, from the lab's own picture host, sending in three ways"
for how in whole heeds; do at=$([ $how = whole ] && echo 5910 || echo 5920); node "$LAB/pictures-host.mjs" "$PICS" $at $((at + 1)) $how > "$LAB/logs/pictures-$how.log" 2>&1 & done; sleep 2
ways() { local line how v; for line in oldphone phone; do for how in pieces:5900 whole:5910 heeds:5920; do for v in before $([ $line = oldphone ] && echo after); do echo "$v-${how%:*} $v $line ${how#*:}"; done; done; done; }
one_way() { read -r as v line at <<< "$2"; timeout 200 node "$LAB/walk.mjs" --as="$as" --site="${3}" --line="$line" --pics="$at" --orders=$((at + 1)) --lane="$LANE" --go=2 --steps=0 | cut -c1-330; }
export -f one_way; export PORT_before="${PORT[before]}" PORT_after="${PORT[after]}"
ways | timed xargs -d '\n' -P 2 --process-slot-var=LANE -I{} bash -c 'set -- {}; p="PORT_$2"; one_way x "$1 $2 $3 $4" "${!p}"'
fi
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
