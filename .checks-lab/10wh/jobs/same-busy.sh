#!/usr/bin/env bash
# The search for people out of touch for 24 months, before and after: time in turns; the same answer for everybody of a busy venue; the same answers in random fillings, as many as fit.
LABDIR="$(dirname "$0")/.."; source "$LABDIR/common.sh"; bad=0
# "Before" is the search as it stands on the master this branch stands on, with #820 (T-1068) in it: looked at, not taken on trust.
BASE=$(cat "$LAB/base.txt"); git -C "$GITHUB_WORKSPACE" fetch -q --depth=1 origin "$BASE" && [ "$(git -C "$GITHUB_WORKSPACE" rev-parse "$BASE:packages/api/src/services/people-retention.ts")" = "$(git hash-object --no-filters "$LAB/before.ts")" ] && grep -q "^export function loneEnquiryDue" "$LAB/before.ts" \
  && say "BEFORE = the service file of master $BASE, #820 (T-1068) in it. AFTER = this branch on that same master." || { say "BEFORE IS NOT MASTER'S FILE"; exit 1; }
timed db_up || exit 1; timed small || exit 1; timed capture || exit 1
say "=== time, in turns: a busy venue where ${DUE:-200} people are due, the statement as the code sends it, one connection"
timed fill tenx_writes_busy ${BUSYSIZE:-0.1} || exit 1; createdb -T tenx_writes_busy tenx_writes_clock; due tenx_writes_clock ${DUE:-200}; turns tenx_writes_clock ${TURNS:-4} 60; dropdb tenx_writes_clock
say "=== a busy venue, everybody, with ${N1:-400} made-up people of every kind of tie put into it and ${N2:-200} into a second venue"
cases tenx_writes_busy 0.5 "CALL tenx.cases('b1', '$BUSY', 'b2', ${N1:-400}, 0.35, 0.02, '$CUT'); CALL tenx.cases('b2', md5('b2venue')::uuid, 'b1', ${N2:-200}, 0.35, 0.02, '$CUT');" || exit 1; Q -d tenx_writes_busy -c "VACUUM ANALYZE"
people tenx_writes_busy 20 "md5(id::text || 'drawn')"
ask tenx_writes_busy fence-sets sets 120 || { say "THE NEW SEARCH DID NOT GET THROUGH EVERYBODY"; bad=1; }
Q -d tenx_writes_busy -v cutoff="$CUT" -f "$LAB/branches.sql" | forks busy
ask tenx_writes_busy now-sets before ${BUSYFOR:-330} || say "today's search did not get through everybody in its time: the people it did get through are compared"
ask tenx_writes_busy fence-sets after 120 before_done && same tenx_writes_busy before after sets || bad=1
say "=== random fillings: twelve venues of forty people each time, every kind of tie, every side set compared, person by person"
: > "$LAB/logs/forks.txt"; rounds=0; asked=0; named=0
while [ $rounds -lt ${ROUNDS:-40} ] && room 100 "a further random filling" > /dev/null; do
  rounds=$((rounds + 1)); db=tenx_writes_r$rounds; createdb -T tenx_small $db; cases $db 0.$((1000 + rounds)) "$(filling r$rounds ${VENUES:-12}) CALL tenx.chosen('r$rounds', '$CUT');" || exit 1
  people $db 10 "md5(id::text || 'drawn')"; least=${WHOLEFILLING:-250}; ask $db now-sets before $((JOBEND - SECONDS - 40)) || { least=1; say "stopped by the clock: the people it did get through are compared"; }
  ask $db fence-sets after 60 before_done && LEAST=$least same $db before after sets || bad=1
  asked=$((asked + $(Q -d $db -c "SELECT count(*) FROM tenx.few WHERE g IN (SELECT g FROM tenx.before_done)"))); named=$((named + $(Q -d $db -c "SELECT count(*) FROM tenx.before")))
  Q -d $db -c "CREATE TABLE tenx.sets AS TABLE tenx.after" && Q -d $db -v cutoff="$CUT" -f "$LAB/branches.sql" >> "$LAB/logs/forks.txt" || exit 1
  if [ $rounds = 1 ]; then order $db 200 || bad=1; say "three planted mistakes, which the comparison must see:"; for n in 1 2 3; do mistake $db "mistake $n" wrong$n-sets before || bad=1; done; fi
  dropdb $db
done
say "RANDOM FILLINGS: $rounds, people asked about $asked, named and compared by every side set $named"; [ $named -ge ${ATLEAST:-1500} ] || { say "FEWER THAN ${ATLEAST:-1500}"; bad=1; }
say "=== how many of them went through each fork (of the filling | of the added); LEFT OUT: how many there were | how many the search named. MISSING may be above 0 only in a filling the clock stopped"
forks random < "$LAB/logs/forks.txt"
[ $bad = 0 ] && say 'EVERY ANSWER THE SAME' || say 'SOMETHING DIFFERS OR WAS NOT SEEN'; exit $bad
