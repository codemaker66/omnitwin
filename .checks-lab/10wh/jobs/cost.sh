#!/usr/bin/env bash
# The built API with a very large venue and a busy one: processor per request, the longest block, memory, live connections, two hundred people at once.
source "$(dirname "$0")/../lab.sh"
T="$LAB/tools"; nproc; free -m | sed -n 2p; node --version
timed db_up || exit 1
timed small || exit 1
timed fill tenx_busy 0.1 || exit 1
timed fill tenx_huge 1.0 || exit 1
cd "$GITHUB_WORKSPACE" || exit 1
built() { pnpm --filter @omnitwin/reconstruction-foundry build && pnpm --filter @omnitwin/reconstruction-foundry-cli build && pnpm --filter @omnitwin/api build && pnpm --filter @omnitwin/api --prod deploy /tmp/app; }
timed built > "$LAB/logs/build.log" 2>&1 || { tail -30 "$LAB/logs/build.log"; exit 1; }
export TENX_NEED=/tmp/app
declare -A UP=()
up() { # up <db> <port> [more]
  local db=$1 port=$2; shift 2
  (cd /tmp/app && exec node --conditions=omnitwin-dist --expose-gc "$T/api.mjs" --root=/tmp/app --db="$db" --port="$port" --out="$LAB/results/prof" "$@") > "$LAB/logs/api-$port.log" 2>&1 & UP[$port]=$!
  for _ in $(seq 1 120); do grep -q '"ready":true' "$LAB/logs/api-$port.log" && { cat "$LAB/logs/api-$port.log"; return 0; }; sleep 0.25; done; tail -20 "$LAB/logs/api-$port.log"; return 1
}
down() { kill -TERM "${UP[$1]}" 2>/dev/null; wait "${UP[$1]}" 2>/dev/null; true; }
up tenx_huge 3624 --sentry --log
timed node "$T/cost.mjs" --port=3624 --db=tenx_huge --label=huge --n=10 "--prof=rota, week from|plans to review|diary, a year|client file, busiest|clients, find Smith|event sheet, short"
down 3624
node "$T/prof.mjs" "$LAB"/results/prof/huge-*.cpuprofile 12
up tenx_busy 3625 --sentry --log
timed node "$T/cost.mjs" --port=3625 --db=tenx_busy --label=busy --n=10 "--prof=who am I|diary, a month|rota, week from"
node "$T/prof.mjs" "$LAB"/results/prof/busy-*.cpuprofile 12
down 3625
say "the same without the monitoring library and the log, for the price of those two"
up tenx_busy 3625
timed node "$T/cost.mjs" --port=3625 --db=tenx_busy --label=busy-bare --n=60 "--only=who am I|venue|rooms|diary, a week|live|notices, unread"
down 3625
up tenx_busy 3625 --sentry --log
timed node "$T/cost.mjs" --port=3625 --db=tenx_busy --label=busy-watched --n=60 "--only=who am I|venue|rooms|diary, a week|live|notices, unread"
down 3625
say "two hundred people in one second, 11 ms from the database"
node "$T/line.mjs" --listen=5700 --delay=11 --connect=90 & LINE=$!
up tenx_busy 3626 --dbport=5700 --sentry --log
timed timeout 200 node "$T/burst.mjs" --port=3626 --db=tenx_busy --label=busy
down 3626
say "the same with thirty database connections in place of ten"
sed -i 's/POOL_SIZE = 10;/POOL_SIZE = 30;/' /tmp/app/dist/db/client.js; grep -n "POOL_SIZE = " /tmp/app/dist/db/client.js
up tenx_busy 3627 --dbport=5700 --sentry --log
timed timeout 150 node "$T/burst.mjs" --port=3627 --db=tenx_busy --label=busy-thirty "--only=venue, rooms|desk|diary"
down 3627; kill $LINE
sed -i 's/POOL_SIZE = 30;/POOL_SIZE = 10;/' /tmp/app/dist/db/client.js
say "live connections"
createdb -T tenx_busy tenx_live
for n in 1 50 500; do
  up tenx_live $((3700 + n)) --log > /dev/null
  timed timeout 200 node "$T/live.mjs" --port=$((3700 + n)) --db=tenx_live --label=live --n=$n --seconds=42
  down $((3700 + n))
done
say "memory"
up tenx_busy 3625 --sentry --log
timed timeout 260 node "$T/memory.mjs" --port=3625 --db=tenx_busy --label=busy --n=2000
down 3625
du -sh "$LAB/results"; true
