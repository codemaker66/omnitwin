#!/usr/bin/env bash
# The 24-month pass itself, old and new, each on its own copy of one database: the same result, and every row of every table the same afterwards.
LABDIR="$(dirname "$0")/.."; source "$LABDIR/common.sh"; bad=0
timed db_up || exit 1; timed small || exit 1; timed capture || exit 1
stamp() { date -u +%Y-%m-%dT%H:%M:%S.%3NZ; }
filling() { python3 -c "
for i in range($2):
  t=lambda k: '$1x%d' % (k % $2)
  print(\"CALL tenx.cases('%s', md5('%svenue')::uuid, '%s', 40, %s, %s, '$CUT');\" % (t(i), t(i), t(i+1), [0.15,0.4,0.7,1.0][i%4], [0.0,0.02,0.06,0.0][(i//4)%4]))"; }
# both <db> <name> <mode> [limits]: the old pass and the new one side by side, then the results and all tables
both() {
  local db=$1 n=$2 m=$3; shift 3
  night ${db}_before before $m "$@" --out="$LAB/results/$db-$n-before.json" & local p=$!; night ${db}_after after $m "$@" --out="$LAB/results/$db-$n-after.json"; wait $p
  cmp "$LAB/results/$db-$n-before.json" "$LAB/results/$db-$n-after.json" && say "$db $n: the two results are the same, letter for letter, the list of people kept included" || bad=1
  grep -q '"people":[1-9]' "$LAB/results/$db-$n-after.json" || { say "$db $n: NOBODY ERASED, so nothing was compared"; bad=1; }
  left $db ${db}_before ${db}_after "$since" || bad=1
}
for round in 1 2 3; do
  db=tenx_writes_p$round; createdb -T tenx_small $db; cases $db 0.7$round "$(filling p$round 12)" || exit 1; for w in before after; do createdb -T $db ${db}_$w; done; since=$(stamp)
  say "=== random filling $round: a rehearsal, a night with the night's own limits, then nights until nothing is left"
  both $db rehearsal rehearsal; both $db night night; both $db everything night --people=100000 --enquiries=100000 --examined=100000 --budget=600000
done
say "=== the busy venue, with 400 made-up people of every kind of tie put into it: a night as it is, and one with all the time it wants"
timed fill tenx_writes_busy 0.1 || exit 1
cases tenx_writes_busy 0.5 "CALL tenx.cases('b1', '$BUSY', 'b2', 400, 0.35, 0.02, '$CUT'); CALL tenx.cases('b2', md5('b2venue')::uuid, 'b1', 200, 0.35, 0.02, '$CUT');" || exit 1; Q -d tenx_writes_busy -c "VACUUM ANALYZE"
for w in before after own_before own_after; do createdb -T tenx_writes_busy tenx_writes_busy_$w; done; since=$(stamp)
night tenx_writes_busy_own_after after night
night tenx_writes_busy_own_before before night & own=$!
both tenx_writes_busy patient night --budget=1500000; wait $own
Q -d tenx_writes_busy_own_before -c "SELECT 'erased on the copy where the old night kept to its 150 seconds: ' || count(*) FILTER (WHERE erased_at >= '$NOW') FROM contacts"; Q -d tenx_writes_busy_own_after -c "SELECT 'erased on the copy where the new one did: ' || count(*) FILTER (WHERE erased_at >= '$NOW') FROM contacts"
[ $bad = 0 ] && say 'THE SAME ROWS LEFT IN EVERY TABLE' || say 'SOMETHING DIFFERS'
exit $bad
