#!/usr/bin/env bash
# How long a person waits when the line dies without a word: today's page and the trial mends, turn about on one machine.
source "$(dirname "$0")/../lab.sh"
source "$LAB/common.sh"
createdb -T tenx_busy tenx_slow || exit 1
stack tenx_busy 3611 --delay=11 --connect=37 --prod-pool || exit 1
stack tenx_slow 3621 --delay=11 --connect=37 --prod-pool || exit 1
node "$LAB/waits.mjs" --api=3611 --db=tenx_busy --slow=3621 --slowdb=tenx_slow --width=22 --until=660 & WAITS=$!
wait $BEFORE || exit 1; wait $AFTER || exit 1
free -m | sed -n 2p; touch "$LAB/ready"
wait $WAITS; echo "status $?"; free -m | sed -n 2p
grep -v '"ready"' "$LAB/logs/stack-3621.log" | tail -5
