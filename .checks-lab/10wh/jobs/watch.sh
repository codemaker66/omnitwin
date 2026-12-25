#!/usr/bin/env bash
# Real pages in an office of 20 computers while the server is released: a Diary and a Day Board that stand open, and a colleague who opens the pipeline in that minute. As it is, and with the changes.
source "$(dirname "$0")/../lab.sh"
timed db_up && timed small && timed fill tenx_busy 0.1 || exit 1
for v in w1 w2; do createdb -T tenx_busy "tenx_$v" || exit 1; done
timed chromium_in || exit 1
cat "$LAB/clock.patch" "$LAB/asleep.patch" "$LAB/server.patch" > "$LAB/all.patch"
timed site_build base || exit 1
timed second_tree all all.patch || exit 1
TENX_TREE="$TREES/all" timed site_build all || exit 1
V=7a000000-0000-4000-8000-000000000001
round() { # name, tree, built site, crowd port, site port, how the simulated pages behave
  local log="$LAB/logs/crowd-$1.log" new="" i
  TENX_TREE="$2" node "$LAB/crowd.mjs" --db="tenx_$1" --port="$4" --label="$1" --out="$LAB/results" --delay=11 --computers=19 --steps=edit,release --clients="$6" > "$log" 2>&1 & local crowd=$!
  for i in $(seq 1 120); do grep -q "computers" "$log" && break; sleep 0.5; done
  node "$LAB/front.mjs" --dist="$LAB/build/$3" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="$5" --api=$(($4 + 10)) --rtt=20 --address=same --fresh=50 > "$LAB/logs/front-$5.log" 2>&1 & local front=$!
  for i in $(seq 1 60); do grep -q ready "$LAB/logs/front-$5.log" && break; sleep 0.25; done
  node "$LAB/idle.mjs" --out="$LAB/results" --port="$5" --pages=diary,dayboard --together=2 --settle=20 --watch=270 --front=2 --hidden=0 --label="watch-$1" --seek="Rewritten just before" --shot & local pages=$!
  # A colleague rewrote today's bookings just as the old server went: nothing was told on the line, only a read brings it.
  for i in $(seq 1 400); do grep -q " edit: " "$log" && break; sleep 0.5; done
  sleep 40; psql -X -q -d "tenx_$1" -c "update bookings set title = 'Rewritten just before' where venue_id = '$V' and starts_at::date = current_date and deleted_at is null"
  # The lines drop: a colleague comes in three seconds later.
  for i in $(seq 1 400); do [ "$(curl -s "http://127.0.0.1:$(($5 + 2))/net" | grep -oE '"sockets":[0-9]+')" = '"sockets":0' ] && break; sleep 0.2; done
  say "the lines dropped"; sleep 2
  node "$LAB/idle.mjs" --out="$LAB/results" --port="$5" --pages=pipeline --settle=1 --watch=75 --front=1 --hidden=0 --label="new-$1" --find='[data-testid^="opportunity-"]' --shot & new=$!
  wait $crowd; wait $pages; wait $new; kill $front; cat "$log"
}
say "as it is"; round w1 "$TENX_TREE" base 3700 5690 today
say "with the changes"; round w2 "$TREES/all" all 3740 5790 asleep
say done
