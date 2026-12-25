#!/usr/bin/env bash
# Finding a person: today's code and three mends, turn about, at five sizes of venue. The query compiler is off, as in the live provider's public build.
source "$(dirname "$0")/../lab.sh"; source "$LAB/patchlab.sh"
nproc; free -m | sed -n 2p; df -h "$RUNNER_TEMP" | tail -1
timed db_up || exit 1
sq -d postgres -c "select 'jit ' || current_setting('jit') || ', compiler there: ' || pg_jit_available() || ', collate ' || datcollate from pg_database where datname = 'postgres'"
timed small || exit 1
timed second_tree after after.patch || exit 1
AFTER="$TREES/after"
five() { # five <db> <label> <what> <rounds> [stack options]
  local db=$1 label=$2 what=$3 rounds=$4; shift 4
  stack "$db" 3620 "$@" > /dev/null && stack "${db}_one" 4620 "$@" > /dev/null && TENX_TREE="$AFTER" stack "${db}_one" 5620 "$@" > /dev/null && TENX_TREE="$AFTER" stack "${db}_ix" 6620 "$@" > /dev/null \
    && TENX_TREE="$AFTER" stack "${db}_set" 7620 "$@" > /dev/null || return 1
  local w; for w in $what; do timed node "$LAB/clocks.mjs" --variants="today:3620:$db,indexes:4620:${db}_one,indexes+code:5620:${db}_one,all:6620:${db}_ix,all+setting:7620:${db}_set" --what="$w" --rounds="$rounds" --label="$label"; done
}
down() { local p; for p in 3620 4620 5620 6620 7620; do stack_down $p; done; }
timed fill tenx_busy 0.1 || exit 1; timed variants tenx_busy || exit 1
five tenx_busy busy "search lookups" 5; down
five tenx_busy busy-live few 4 --delay=11 --connect=90 --prod-pool
timed node "$LAB/crowd.mjs" --variants="today:3620:tenx_busy,all+setting:7620:tenx_busy_set" --rounds=2 --label=busy-live; down
for s in 0.02 0.05 0.3; do n=tenx_s${s#0.}; timed fill $n $s && variants $n && five $n "size-$s" few 2; down; for d in $n ${n}_one ${n}_ix ${n}_set; do dropdb $d; done; done
timed fill tenx_huge 1.0 || exit 1; timed variants tenx_huge || exit 1
five tenx_huge huge "search lookups" 3; down
five tenx_huge huge-live few 2 --delay=11 --connect=90 --prod-pool; down
