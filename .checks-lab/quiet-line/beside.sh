#!/usr/bin/env bash
# Runs beside the pages, once the simulator is up: the simulator's own log of the browser, and every three seconds how long the simulator takes to start
# the smallest of programs, how busy this Mac is and how much it swaps.   beside.sh <the simulator> <folder>
udid="$1"; out="$2"
xcrun simctl spawn "$udid" log stream --style compact --predicate 'process == "MobileSafari" OR process BEGINSWITH "com.apple.WebKit" OR (process == "runningboardd" AND eventMessage CONTAINS[c] "suspend")' > "$out/results-simulator.log" 2>&1 & stream=$!
trap 'kill $stream 2>/dev/null; exit 0' TERM INT
ms() { perl -MTime::HiRes=time -e 'printf "%d", time*1000'; }
while :; do
  from="$(ms)"; xcrun simctl spawn "$udid" notifyutil -g com.apple.springboard.lockstate > /dev/null 2>&1; code=$?; took=$(( $(ms) - from ))
  echo "$(date -u +%T) the simulator answered after $took ms ($code), load $(sysctl -n vm.loadavg), $(sysctl -n vm.swapusage | cut -d' ' -f1-7), $(vm_stat | awk -F: '/Pages free|Pageins|Swapins|Swapouts/ {gsub(/[ .]/,"",$2); printf "%s %s, ", $1, $2}')" >> "$out/results-beside.txt"
  sleep 3 & wait $!
done
