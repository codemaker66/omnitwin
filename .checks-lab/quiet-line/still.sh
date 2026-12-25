#!/usr/bin/env bash
# A story stands still: nothing has come from the browser for five seconds. Who is it: the page, the browser, the simulator or this Mac?   still.sh <story> <port>
# Looks once from outside: the busiest programs, and for a second at what each of the simulator's browser programs is doing.
out="${BESIDE:?}"; story="$1"
{ echo "== $story, nothing for 5 s, $(date -u +%T)"; uptime; sysctl -n vm.swapusage; ps -Ao pid,state,pcpu,pmem,etime,comm -r | head -16 | cut -c1-150; } >> "$out/results-still.txt" 2>&1
n=0
for program in MobileSafari.app/MobileSafari com.apple.WebKit.WebContent com.apple.WebKit.Networking; do
  for pid in $(pgrep -f "RuntimeRoot.*$program" | head -3); do
    n=$((n+1)); sudo -n sample "$pid" 1 -mayDie -file "$out/results-sample-$story-$(basename "$program")-$pid.txt" > /dev/null 2>&1 &
  done
done
wait; echo "looked at $n programs, done at $(date -u +%T)" >> "$out/results-still.txt"
