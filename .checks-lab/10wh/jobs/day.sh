#!/usr/bin/env bash
# Memory in the browser over a long working day: the built site, the real API and an ordinary busy venue. At most 20 minutes.
# One person in one browser goes through a working day in minutes here, so this one copy of the API counts no requests (no-number.patch); the first run was stopped by that count.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p; lscpu | grep "Model name"
timed db_up && timed small && timed fill tenx_busy 0.1 || exit 1
timed chromium_in || exit 1
timed site_build base || exit 1
git -C "$GITHUB_WORKSPACE" apply --whitespace=nowarn "$LAB/no-number.patch" && git -C "$GITHUB_WORKSPACE" diff --stat | cat || exit 1
stack tenx_busy 3629 --clerk=298,294 --delay=11 --connect=90 --prod-pool || exit 1
export NODE_OPTIONS=--max-old-space-size=6000
PLAN=$(psql -X -t -A -d tenx_busy -c "select tenx.id('plan1', 1)")
FRONTS=()
front() { # <built site> <port> [more]
  local name=$1 port=$2; shift 2
  node "$LAB/front.mjs" --dist="$LAB/build/$name" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="$port" --api=3629 --rtt=20 --address=each "$@" > "$LAB/logs/front-$port.log" 2>&1 & FRONTS+=($!)
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/front-$port.log" && return 0; sleep 0.25; done
  tail -20 "$LAB/logs/front-$port.log"; return 1
}
front base 5690 && front base 5700 --line=stand-in && front base 5710 --line=stand-in || exit 1
go() { say "$*"; node "$LAB/day.mjs" --out="$LAB/results" --plan="$PLAN" "$@"; }
# 1. The walk, alone on the machine, so that the presses are timed in peace.
go --mode=walk --port=5690 --rounds=50 --until=560 --label=walk
say "walk done at $SECONDS s"
# 2. A whole day on the open Day Board and the open Diary, and beside it each page alone, left and entered 20 times.
P=()
go --mode=day --port=5700 --pages=dayboard --hours=8 --seconds=160 --label=day-dayboard & P+=($!)
go --mode=day --port=5710 --pages=diary --hours=8 --seconds=160 --label=day-diary & P+=($!)
go --mode=loop --port=5690 --pages=diary,dayboard,sheet,client,rota,proposals,pipeline,clients --together=2 --times=20 --until=260 --label=loop & P+=($!)
wait "${P[@]}"
say "days and pages done at $SECONDS s"
kill "${FRONTS[@]}" 2>/dev/null; stack_down 3629
say "ended at $SECONDS s"
