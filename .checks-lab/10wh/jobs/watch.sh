#!/usr/bin/env bash
# Real pages in an office of 20 computers while the server is released: a Diary and a Day Board that stand open, and a colleague who opens the pipeline in that minute.
# The same office at the server before the change and at the server with it, one after the other on one machine. The site is the same in both: no page was changed.
source "$(dirname "$0")/../lab.sh"
timed second_tree before before.patch || { tail -30 "$LAB"/logs/install-before.log "$LAB"/logs/types-before.log; exit 1; }
timed db_up && timed small && timed fill tenx_busy 0.1 || exit 1
# One venue's team: the server holds the first 500 people of all teams, and the made-up data has two venues of 260.
psql -q -X -d tenx_busy -c "update users set clerk_id = null where clerk_id like 'user_made_up_2_%'" || exit 1
for v in before after; do createdb -T tenx_busy "tenx_$v" || exit 1; done
timed chromium_in || exit 1
timed site_build base || exit 1
V=7a000000-0000-4000-8000-000000000001
who() { psql -X -t -A -d tenx_busy -c "select json_build_object('id', id, 'email', email, 'name', name) from users where clerk_id = 'user_made_up_1_$1'"; }
STAYS=$(who 20); COMES=$(who 21); say "who stays: $STAYS; who comes: $COMES"
bad=0
round() { # before|after, tree, crowd port, site port
  local log="$LAB/logs/crowd-$1.log" i
  TENX_TREE="$2" node "$LAB/crowd.mjs" --db="tenx_$1" --port="$3" --label="$1" --out="$LAB/results" --delay=11 --computers=19 --pages=old --steps=edit,release --linger=90 > "$log" 2>&1 & local crowd=$!
  for i in $(seq 1 240); do grep -q " computers" "$log" && break; kill -0 $crowd 2>/dev/null || break; sleep 0.5; done
  node "$LAB/front.mjs" --dist="$LAB/build/base" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="$4" --api=$(($3 + 10)) --rtt=20 --address=same > "$LAB/logs/front-$4.log" 2>&1 & local front=$!
  for i in $(seq 1 60); do grep -q ready "$LAB/logs/front-$4.log" && break; sleep 0.25; done
  node "$LAB/idle.mjs" --out="$LAB/results" --port="$4" --pages=diary,dayboard --together=2 --settle=20 --watch=200 --front=2 --hidden=0 --label="watch-$1" --member=20 --key="$3" --who="$STAYS" --seek="Rewritten just before" --shot & local pages=$!
  # A colleague rewrote today's bookings just as the old server went: nothing was told on the line, only a read brings it.
  for i in $(seq 1 400); do grep -q " edit: " "$log" && break; sleep 0.5; done
  sleep 3; psql -X -q -d "tenx_$1" -c "update bookings set title = 'Rewritten just before' where venue_id = '$V' and starts_at::date = current_date and deleted_at is null"
  # The lines drop: a colleague comes in two seconds later.
  for i in $(seq 1 600); do [ "$(curl -s "http://127.0.0.1:$(($4 + 2))/net" | grep -oE '"sockets":[0-9]+')" = '"sockets":0' ] && break; sleep 0.2; done
  say "the lines dropped"; sleep 2
  node "$LAB/idle.mjs" --out="$LAB/results" --port="$4" --pages=pipeline --settle=1 --watch=55 --front=1 --hidden=0 --label="new-$1" --member=21 --key="$3" --who="$COMES" --find='[data-testid^="opportunity-"]' --shot & local new=$!
  wait $crowd || { echo "the crowd of $1 ended badly"; bad=1; }; wait $pages || bad=1; wait $new || bad=1; kill $front; cat "$log"
}
say "BEFORE the change"; round before "$TREES/before" 13700 5690
say "AFTER the change"; round after "$GITHUB_WORKSPACE" 13800 5790
say "done at $SECONDS s"; exit $bad
