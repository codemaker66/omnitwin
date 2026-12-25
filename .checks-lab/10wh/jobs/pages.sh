#!/usr/bin/env bash
# What real pages do while nobody touches them: in front, with another tab in front, and looked at again.
source "$(dirname "$0")/../lab.sh"
timed db_up && timed small && timed fill tenx_busy 0.1 || exit 1
timed chromium_in || exit 1
cat "$LAB/clock.patch" "$LAB/asleep.patch" > "$LAB/client.patch"
timed site_build base || exit 1
timed second_tree client client.patch || exit 1
TENX_TREE="$TREES/client" timed site_build client || exit 1
timed stack tenx_busy 3629 --web=https://site.localhost:5690 --delay=11 --connect=90 --prod-pool || exit 1
up() { node "$LAB/front.mjs" --dist="$LAB/build/$1" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="$2" --api=3629 --rtt=20 --address="$3" > "$LAB/logs/front-$2.log" 2>&1 & for _ in $(seq 1 40); do grep -q ready "$LAB/logs/front-$2.log" && return 0; sleep 0.25; done; cat "$LAB/logs/front-$2.log"; return 1; }
up base 5690 each && up client 5790 each || exit 1
idle() { node "$LAB/idle.mjs" --out="$LAB/results" --settle=20 "$@"; }
P=(); hold() { wait "${P[@]}"; P=(); }
say "staff pages as they are"; idle --port=5690 --pages=blank,diary,dayboard,desk --front=70 --hidden=65 --label=staff --shot
say "Day Board: as it is and with the clock change, on a slow processor (x4) and not"
idle --port=5790 --pages=dayboard,wall --front=70 --hidden=0 --together=2 --label=clock & P+=($!); idle --port=5690 --pages=wall --front=70 --hidden=0 --label=wall --shot & P+=($!); hold
idle --port=5690 --pages=dayboard,diary --cpu=4 --front=70 --hidden=0 --together=2 --label=slow & P+=($!); idle --port=5790 --pages=dayboard --cpu=4 --front=70 --hidden=0 --label=slow-clock & P+=($!); hold
say "with a colleague's change every 30 s"
node "$LAB/edits.mjs" --db=tenx_busy --port=3629 --first=28 --every=30 --times=6 & P+=($!)
idle --port=5690 --pages=diary,dayboard,desk --front=60 --hidden=60 --together=3 --label=edits --events & P+=($!); idle --port=5790 --pages=diary,dayboard --front=60 --hidden=60 --together=2 --label=edits-client --events & P+=($!); hold
EV=$(psql -X -t -A -d tenx_busy -c "select l.event_id from event_configuration_links l join configurations c on c.id = l.configuration_id where c.review_status = 'approved' order by 1 limit 1")
RV=$(psql -X -t -A -d tenx_busy -c "select id from configurations where review_status in ('submitted', 'under_review') order by id limit 1")
say "the two pages that ask most by themselves: an event's day page and a plan under review"
idle --port=5690 --pages=ops,review --front=60 --hidden=60 --together=2 --label=ops --shot "--ids={\"event\":\"$EV\",\"review\":\"$RV\"}"
say "public pages, slow processor (x4)"; idle --port=5690 --pages=front,login,tradeshouse,quiz --cpu=4 --front=40 --hidden=30 --label=public --shot
idle --port=5690 --pages=fresh,landing,pricing,livinghall --cpu=4 --front=40 --hidden=30 --label=public2 --shot
say done
