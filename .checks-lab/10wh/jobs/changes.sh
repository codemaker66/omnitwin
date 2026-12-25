#!/usr/bin/env bash
# How many times a change reaches the API when the line dies; which pages show nothing when a first reading fails; dropped packets; other browsers; the heaviest readings.
source "$(dirname "$0")/../lab.sh"
source "$LAB/common.sh"
stack tenx_busy 3611 --delay=11 --connect=37 --prod-pool || exit 1
node "$LAB/changes.mjs" --api=3611 --db=tenx_busy --width=20 & CHANGES=$!
sysctl net.ipv4.tcp_retries2
node "$LAB/more.mjs" --do=dropped --label="the system repeats 15 times" --api=3611 --db=tenx_busy & DROPPED=$!
wait $BEFORE || exit 1; wait $AFTER || exit 1
free -m | sed -n 2p; touch "$LAB/ready"
(cd "$TENX_TREE" && timeout 240 pnpm --filter @omnitwin/web exec playwright install --with-deps firefox webkit) > "$LAB/logs/others.log" 2>&1; say "the other browsers are in, status $?"
wait $DROPPED; wait $CHANGES
sudo sysctl -w net.ipv4.tcp_retries2=5
node "$LAB/more.mjs" --do=dropped --label="the system gives up after 5" --api=3611 --db=tenx_busy & DROPPED=$!
node "$LAB/sweep.mjs" --api=3611 --db=tenx_busy --width=12
timeout 330 node "$LAB/more.mjs" --do=others --api=3611 --db=tenx_busy
wait $DROPPED
timed fill tenx_huge 1.0 && psql -X -q -d tenx_huge -c "UPDATE venues SET slug = 'trades-hall-glasgow' WHERE id = '7a000000-0000-4000-8000-000000000001'" && stack tenx_huge 3631 --delay=11 --connect=37 --prod-pool \
  && timeout 200 node "$LAB/more.mjs" --do=heavy --label=huge --api=3631 --db=tenx_huge
