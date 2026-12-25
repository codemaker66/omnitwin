#!/usr/bin/env bash
# Every read the staff pages make, at a very large venue after ten years, and what grows between the ordinary size and that one.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p
timed db_up || exit 1
timed small || exit 1
timed fill tenx_huge 1.0 > "$LAB/logs/fill-huge.log" 2>&1 || { tail -20 "$LAB/logs/fill-huge.log"; exit 1; }
psql -X -d tenx_huge -c "show jit" -c "select relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) from pg_stat_user_tables order by pg_total_relation_size(relid) desc limit 14"
stack tenx_huge 3611 || exit 1
timed node "$LAB/bench/reads.mjs" --port=3611 --db=tenx_huge --label=huge --n=7
stack_down 3611
timed fill tenx_mid 0.03 > "$LAB/logs/fill-mid.log" 2>&1 || { tail -20 "$LAB/logs/fill-mid.log"; exit 1; }
stack tenx_mid 3616 || exit 1
timed node "$LAB/bench/reads.mjs" --port=3616 --db=tenx_mid --label=mid --n=7
stack_down 3616
