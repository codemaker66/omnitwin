#!/usr/bin/env bash
# An office of 20 computers with three pages each: a quiet time, one change in the Diary, a release of the server; as it is, and with each change alone.
source "$(dirname "$0")/../lab.sh"
timed db_up && timed small && timed fill tenx_busy 0.1 || exit 1
for v in t20 t10 t5 s20 a20 b20 t3 w50 v50; do createdb -T tenx_busy "tenx_$v" || exit 1; done
timed second_tree server server.patch || exit 1
run() { # name, tree, port, options...
  local name=$1 tree=$2 port=$3; shift 3
  TENX_TREE="$tree" node "$LAB/crowd.mjs" --db="tenx_$name" --port="$port" --label="$name" --out="$LAB/results" --delay=11 "$@" > "$LAB/logs/crowd-$name.log" 2>&1
  echo "=== $name"; cat "$LAB/logs/crowd-$name.log"
}
BASE="$TENX_TREE"
say "first round"
run t20 "$BASE" 3700 --computers=20 --quiet=120 & sleep 35
run s20 "$TREES/server" 3720 --computers=20 --quiet=120 & sleep 35
run t10 "$BASE" 3740 --computers=10 --quiet=120 & sleep 35
run t5 "$BASE" 3760 --computers=5 --quiet=120 &
wait
say "second round"
run a20 "$TREES/server" 3780 --computers=20 --quiet=60 --clients=asleep & sleep 35
run b20 "$TREES/server" 3800 --computers=20 --quiet=60 --clients=both & sleep 35
run t3 "$BASE" 3820 --computers=3 --quiet=60 & sleep 35
run w50 "$BASE" 3840 --computers=50 --one-tab --steps=away --away=3 & sleep 20
run v50 "$TREES/server" 3860 --computers=50 --one-tab --steps=away --away=3 --clients=spread &
wait
say done
