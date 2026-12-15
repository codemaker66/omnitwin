#!/usr/bin/env bash
# Audit lab: run a command while <n> busy loops compete for the processors, then stop those loops.
#   bash .audit-lab/with-load.sh <n> <command...>
set -u
count="$1"; shift
loops=()
for _ in $(seq "$count"); do
  ( while :; do :; done ) &
  loops+=("$!")
done
stop_loops() {
  for one in "${loops[@]}"; do kill "$one" 2>/dev/null; done
  wait 2>/dev/null
}
trap stop_loops EXIT
echo "load: $count busy loops on $(nproc) processors; load average before: $(cut -d' ' -f1-3 /proc/loadavg)"
"$@"
status=$?
echo "load average after: $(cut -d' ' -f1-3 /proc/loadavg)"
exit "$status"
