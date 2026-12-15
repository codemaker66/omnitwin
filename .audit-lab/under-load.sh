#!/usr/bin/env bash
# Runs a command a number of times while every core is kept busy twice over, and puts the load down again:
#   under-load.sh <times> <command...>
# Stops at the first run that fails, with that run's exit code.
set -u
times="$1"; shift
busy=()
for _ in $(seq $(( $(nproc) * 2 ))); do
  timeout 300 sh -c 'while :; do :; done' &
  busy+=("$!")
done
rc=0
for n in $(seq "$times"); do
  echo "run $n of $times with ${#busy[@]} busy loops beside it"
  "$@" || { rc=$?; break; }
done
kill "${busy[@]}" 2>/dev/null
wait 2>/dev/null
exit "$rc"
