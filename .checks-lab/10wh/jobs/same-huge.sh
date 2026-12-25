#!/usr/bin/env bash
# The same search in a very large account. Today's takes seconds a person there, so it is asked about a drawn sample until the clock stops it, and the new one about the same people.
LABDIR="$(dirname "$0")/.."; source "$LABDIR/common.sh"; bad=0
timed db_up || exit 1; timed small || exit 1; timed capture || exit 1; timed fill tenx_writes_huge ${HUGESIZE:-1.0} || exit 1
say "=== time, in turns: ${DUE:-8} people due, the statement as the code sends it, one connection"
createdb -T tenx_writes_huge tenx_writes_clock; due tenx_writes_clock ${DUE:-8}; turns tenx_writes_clock ${TURNS:-3} 120; dropdb tenx_writes_clock
say "=== a drawn sample, half of it of the venue's own people, half of made-up people of every kind of tie put into it"
cases tenx_writes_huge 0.6 "CALL tenx.cases('h1', '$BUSY', 'h2', ${N1:-400}, 0.35, 0.02, '$CUT'); CALL tenx.cases('h2', md5('h2venue')::uuid, 'h1', ${N2:-200}, 0.35, 0.02, '$CUT');" || exit 1; Q -d tenx_writes_huge -c "VACUUM ANALYZE"
due="erased_at IS NULL AND merged_into_id IS NULL AND coalesce(last_contact_at, created_at) < '$CUT'"; all=$(Q -d tenx_writes_huge -c "SELECT count(*) FROM contacts WHERE $due")
people tenx_writes_huge 2 "md5(id::text || 'drawn')" "$due AND ($ADDED OR substr(md5(id::text || 'half'), 1, 2) < '${HALF:-05}')"
ask tenx_writes_huge now-sets before ${HUGEFOR:-720} || say "stopped by the clock, as meant"
ask tenx_writes_huge fence-sets after 200 before_done && same tenx_writes_huge before after sets || bad=1
Q -d tenx_writes_huge -c "SELECT 'SHARE: ' || count(*) || ' of the $all people past the cutoff compared (' || round(100.0 * count(*) / $all, 1) || ' in a hundred), ' || count(*) FILTER (WHERE $ADDED) || ' of them made-up ones' FROM contacts WHERE id IN (SELECT id FROM tenx.few WHERE g IN (SELECT g FROM tenx.before_done))"
Q -d tenx_writes_huge -c "CREATE TABLE tenx.sets AS TABLE tenx.after" && Q -d tenx_writes_huge -v cutoff="$CUT" -f "$LAB/branches.sql" | grep -v "^MISSING" | forks huge
if room 60 "the new search alone on more people"; then people tenx_writes_huge 20 "md5(id::text || 'more')" "$due"; ask tenx_writes_huge fence more $((JOBEND - SECONDS - 20)) || say "the new search alone, stopped by the clock, as meant: its time a person is what counts here"; fi
[ $bad = 0 ] && say 'EVERY ANSWER THE SAME' || say 'SOMETHING DIFFERS OR WAS NOT SEEN'; exit $bad
