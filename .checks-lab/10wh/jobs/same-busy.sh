#!/usr/bin/env bash
# The search for people out of touch for 24 months, before and after: the same answers in random fillings and for everybody of a busy venue; then time, rows and the compiler.
LABDIR="$(dirname "$0")/.."; source "$LABDIR/common.sh"
timed db_up || exit 1; timed small || exit 1; timed capture || exit 1
say "=== random fillings: thirty-two venues of forty people each time, every kind of tie, every side set compared, person by person"
: > "$LAB/logs/forks.txt"; bad=0
filling() { python3 -c "
for i in range($2):
  t=lambda k: '$1x%d' % (k % $2)
  print(\"CALL tenx.cases('%s', md5('%svenue')::uuid, '%s', 40, %s, %s, '$CUT');\" % (t(i), t(i), t(i+1), [0.15,0.4,0.7,1.0][i%4], [0.0,0.02,0.06,0.15][(i//4)%4]))"; }
rounds=0
for round in $(seq 1 10); do
  [ $SECONDS -lt 480 ] || { say "the time for random fillings is up after $rounds of them"; break; }; rounds=$round
  db=tenx_writes_r$round; createdb -T tenx_small $db; cases $db 0.0$round "$(filling r$round 32)" || exit 1
  people $db all; ask $db now-sets before 240s || exit 1; ask $db fence-sets after 120s || exit 1; same $db before after sets || bad=1
  Q -d $db -c "CREATE TABLE tenx.sets AS TABLE tenx.after" && Q -d $db -v cutoff="$CUT" -f "$LAB/branches.sql" >> "$LAB/logs/forks.txt" || exit 1
  if [ $round = 1 ]; then
    for q in now fence; do Q -d $db -c "SET jit = off" -f "$LAB/$q-whole.sql" > "$LAB/logs/$q-rows.txt"; done; cmp "$LAB/logs/now-rows.txt" "$LAB/logs/fence-rows.txt" && say "the whole statement as sent: the same $(wc -l < "$LAB/logs/fence-rows.txt") rows in the same order" || bad=1
    say "three planted mistakes, which the comparison must see:"; for n in 1 2 3; do mistake $db "mistake $n" wrong$n-sets before || bad=1; done
  fi
  [ $round = 1 ] || dropdb $db
done
say "=== how many of them went through each fork (of the filling | of the added); LEFT OUT: how many there were | how many the search named"
forks() { awk -F'|' -v w="$1" '{k=$1"|"$2; if (!(k in o)) {o[k]=++m; n[m]=k} s[k]+=$3; r[k]+=$4} END {for (i=1;i<=m;i++) print "FORK " w "|" n[i] "|" s[n[i]] "|" r[n[i]]}'; }
forks random < "$LAB/logs/forks.txt"
say "=== a busy venue, everybody, with 400 made-up people of every kind of tie put into it and 200 into a second venue"
timed fill tenx_writes_busy 0.1 || exit 1; createdb -T tenx_writes_busy tenx_writes_plain
cases tenx_writes_busy 0.5 "CALL tenx.cases('b1', '$BUSY', 'b2', 400, 0.35, 0.02, '$CUT'); CALL tenx.cases('b2', md5('b2venue')::uuid, 'b1', 200, 0.35, 0.02, '$CUT');" || exit 1; Q -d tenx_writes_busy -c "VACUUM ANALYZE"
people tenx_writes_busy all; ask tenx_writes_busy fence-sets after 200s && Q -d tenx_writes_busy -c "CREATE TABLE tenx.sets AS TABLE tenx.after" && Q -d tenx_writes_busy -v cutoff="$CUT" -f "$LAB/branches.sql" | forks busy
ask tenx_writes_busy now before 420s && same tenx_writes_busy before after || bad=1
say "=== time and rows, one connection, the statement as the code sends it (the plain busy venue)"
for i in 1 2 3; do whole tenx_writes_plain fence 200s; done
[ $bad = 0 ] && say 'EVERY ANSWER THE SAME' || say 'SOMETHING DIFFERS OR WAS NOT SEEN'
say "=== the compiler, had it been on: the whole statement at the busy size"
Q -d tenx_writes_plain -c "SET jit = on" -c "SELECT 'compiler there: ' || pg_jit_available()"
jit() { { echo "SET jit = on; SET statement_timeout = '200s'; EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON)"; cat "$LAB/$2-whole.sql"; echo ";"; } > "$LAB/logs/jit.sql"; psql -X -q -t -A -d "$1" -f "$LAB/logs/jit.sql" > "$LAB/logs/jit.json" 2>&1; say "$1, $2, compiler on: $(python3 "$LAB/plan.py" "$LAB/logs/jit.json" "$LAB/$2-whole.sql" names)"; }
jit tenx_writes_plain fence
# As the note was measured: some 5,200 enquiries, sixteen people found.
createdb -T tenx_writes_plain tenx_writes_note; Q -d tenx_writes_note -c "UPDATE contacts SET last_contact_at = now() WHERE erased_at IS NULL AND id NOT IN (SELECT id FROM contacts WHERE coalesce(last_contact_at, created_at) < '$CUT' AND erased_at IS NULL AND merged_into_id IS NULL ORDER BY id LIMIT 16)" -c "VACUUM ANALYZE contacts" -c "SELECT 'enquiries ' || count(*) FROM enquiries"
jit tenx_writes_note now; jit tenx_writes_note fence; for i in 1 2 3; do whole tenx_writes_note now 60s; whole tenx_writes_note fence 60s; done
say "=== the whole statement as master has it, one connection"
whole tenx_writes_plain now $((1130 - SECONDS))s
whole tenx_writes_plain fence 100s
exit $bad
