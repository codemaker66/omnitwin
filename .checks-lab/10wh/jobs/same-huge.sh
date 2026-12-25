#!/usr/bin/env bash
# The search for people out of touch for 24 months in a very large account: everybody, before and after; then what is left after the change.
LABDIR="$(dirname "$0")/.."; source "$LABDIR/common.sh"; bad=0
timed db_up || exit 1; timed small || exit 1; timed capture || exit 1
timed fill tenx_writes_huge 1.0 || exit 1
Q -d tenx_writes_huge -c "SELECT 'people ' || (SELECT count(*) FROM contacts) || ', enquiries ' || (SELECT count(*) FROM enquiries) || ', of them linked to nobody ' || (SELECT count(*) FROM enquiries WHERE contact_id IS NULL) || ', past 24 months by their own record ' || (SELECT count(*) FROM contacts WHERE erased_at IS NULL AND merged_into_id IS NULL AND coalesce(last_contact_at, created_at) < '$CUT')"
say "=== eight people, in turns, three times, two on each of four connections"
people tenx_writes_huge 8; for i in 1 2 3; do ask tenx_writes_huge now t_now 120s; ask tenx_writes_huge fence t_fence 120s; done; LEAST=8 same tenx_writes_huge t_now t_fence || bad=1
say "=== a drawn sample of 240 with the plans of today's indexes; 400 made-up people of every kind of tie are in the venue now"
cases tenx_writes_huge 0.6 "CALL tenx.cases('h1', '$BUSY', 'h2', 400, 0.35, 0.02, '$CUT'); CALL tenx.cases('h2', md5('h2venue')::uuid, 'h1', 200, 0.35, 0.02, '$CUT');" || exit 1; Q -d tenx_writes_huge -c "VACUUM ANALYZE"
people tenx_writes_huge 240; ask tenx_writes_huge fence s_fence 200s; ask tenx_writes_huge now s_now 300s && same tenx_writes_huge s_now s_fence || bad=1
say "=== everybody: helper indexes make both searches quick enough to finish; an index changes how a row is found, never which"
psql -q -X -d tenx_writes_huge -f "$LAB/lapsed-index.sql"
people tenx_writes_huge 240; ask tenx_writes_huge fence i_fence 200s; ask tenx_writes_huge now i_now 200s; same tenx_writes_huge s_fence i_fence || bad=1; same tenx_writes_huge i_now i_fence || bad=1
people tenx_writes_huge all; ask tenx_writes_huge fence-sets after 420s && Q -d tenx_writes_huge -c "CREATE TABLE tenx.sets AS TABLE tenx.after" && Q -d tenx_writes_huge -v cutoff="$CUT" -f "$LAB/branches.sql" | sed 's/^/FORK huge|/'
[ $bad = 0 ] && say 'SO FAR EVERY ANSWER THE SAME'; ask tenx_writes_huge now before $((1130 - SECONDS))s && same tenx_writes_huge before after || bad=1
[ $bad = 0 ] && say 'EVERY ANSWER THE SAME' || say 'SOMETHING DIFFERS OR DID NOT FINISH'; exit $bad
