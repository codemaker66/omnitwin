#!/usr/bin/env bash
# Every read the staff pages make, at a small and an ordinary busy venue, beside the database and at the live distance from it.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p
timed db_up || exit 1
timed small || exit 1
timed fill tenx_busy 0.1 > "$LAB/logs/fill-busy.log" 2>&1 || { tail -20 "$LAB/logs/fill-busy.log"; exit 1; }
psql -X -t -A -d tenx_busy -c "show jit" -c "select pg_size_pretty(pg_database_size('tenx_busy'))"
stack tenx_small 3613 || exit 1
timed node "$LAB/bench/reads.mjs" --port=3613 --db=tenx_small --label=small --n=7
stack_down 3613
stack tenx_busy 3612 || exit 1
timed node "$LAB/bench/reads.mjs" --port=3612 --db=tenx_busy --label=busy --n=7
stack_down 3612
stack tenx_busy 3614 --delay=11 --connect=90 --prod-pool || exit 1
timed node "$LAB/bench/reads.mjs" --port=3614 --db=tenx_busy --label=busy-delay --n=7
stack_down 3614
# The same few with the query compiler on, to say what it would add if the live database had it.
psql -X -q -c "alter system set jit = on" -c "select pg_reload_conf()" > /dev/null; sleep 1
stack tenx_busy 3615 || exit 1
for one in "clients" "notices" "proposals desk" "reply alarm" "pipeline"; do node "$LAB/bench/reads.mjs" --port=3615 --db=tenx_busy --label="busy-jit-${one// /-}" --only="$one" --n=5; done
stack_down 3615
