#!/usr/bin/env bash
# Runs a command on a narrow line, for measure.mjs --narrowed. On Linux, and it asks for sudo:
#
#   bash scripts/page-moves/narrow-line.sh 9 60 node scripts/page-moves/measure.mjs --dist <folder> --profile phone --narrowed
#
# 9 is the line in Mbit/s and 60 the round trip in milliseconds, as measure.mjs names them for each profile. The command
# has a network to itself, which goes when it ends: nothing else on the computer is slowed.
#
# The line has a lane for each way, as a real one has. By itself `lo` has one for both, and there every request, and the
# receipt for every piece that has come, waits behind all that is still coming.
set -euo pipefail

if [ "$#" -lt 3 ]; then
  echo "How to use it: bash $0 <Mbit/s> <round trip in ms> <command>" >&2
  exit 2
fi
speed=$1
each_way=$(( $2 / 2 ))
shift 2
# What waits in front of a full line: about half a second of it, in packets.
room=$(awk -v speed="$speed" 'BEGIN { room = int(speed * 45); print (room < 100 ? 100 : room) }')
sudo modprobe -a sch_netem sch_prio cls_u32 dummy 2> /dev/null || true

# Everything up to the command itself needs the rights; the command runs as whoever called.
exec sudo -E unshare --net bash -c '
  set -euo pipefail
  speed=$1 each_way=$2 room=$3 user=$4 path=$5 home=$6
  shift 6
  # The browser would try the other address of localhost first, where nobody listens.
  sysctl -qw net.ipv6.conf.all.disable_ipv6=1 net.ipv6.conf.default.disable_ipv6=1
  # Without an address besides its own the browser takes itself for offline. (A made-up one: it leads nowhere.)
  ip link add out0 type dummy
  ip addr add 198.51.100.7/24 dev out0
  ip link set out0 up
  ip route add default via 198.51.100.1 dev out0
  # Packets of the size that a real line has, each of which waits by itself.
  ip link set lo mtu 1500 up
  ethtool -K lo tso off gso off gro off > /dev/null
  tc qdisc add dev lo root handle 1: prio bands 3 priomap 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2
  for lane in 1 2; do
    tc qdisc add dev lo parent "1:$lane" handle "${lane}0:" netem delay "${each_way}ms" rate "${speed}mbit" limit "$room"
  done
  # server.mjs: the site and its API.
  for port in 48443 48444; do
    tc filter add dev lo parent 1: protocol ip prio 1 u32 match ip sport "$port" 0xffff flowid 1:1
    tc filter add dev lo parent 1: protocol ip prio 1 u32 match ip dport "$port" 0xffff flowid 1:2
  done
  exec runuser -u "$user" -- env "PATH=$path" "HOME=$home" "$@"
' narrow-line "$speed" "$each_way" "$room" "$(id -un)" "$PATH" "$HOME" "$@"
