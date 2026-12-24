#!/usr/bin/env bash
# Every read the staff pages make, at three sizes of venue, with the live distance to the database and without it.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p
timed db_up || exit 1
timed small || exit 1
timed fill tenx_busy 0.1 || exit 1
timed fill tenx_huge 1.0 || exit 1
for d in tenx_busy tenx_huge; do psql -X -d $d -c "select relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) from pg_stat_user_tables order by pg_total_relation_size(relid) desc limit 14"; done
stack tenx_huge 3611 || exit 1
timed node "$LAB/bench/reads.mjs" --port=3611 --db=tenx_huge --label=huge --n=7
stack_down 3611
stack tenx_busy 3612 || exit 1
timed node "$LAB/bench/reads.mjs" --port=3612 --db=tenx_busy --label=busy --n=7
stack_down 3612
stack tenx_small 3613 || exit 1
timed node "$LAB/bench/reads.mjs" --port=3613 --db=tenx_small --label=small --n=7
stack_down 3613
stack tenx_busy 3612 --delay=11 --connect=90 --prod-pool || exit 1
timed node "$LAB/bench/reads.mjs" --port=3612 --db=tenx_busy --label=busy-delay --n=5
stack_down 3612
