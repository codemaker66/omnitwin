#!/usr/bin/env bash
# From which size a night's search for people out of touch for 24 months takes longer than the night has (150 seconds): the statement as the code sends it, one connection, before and after.
LABDIR="$(dirname "$0")/.."; source "$LABDIR/common.sh"
timed db_up || exit 1; timed small || exit 1; timed capture || exit 1
size() { Q -d "$1" -c "SELECT '$1: people at the venue ' || (SELECT count(*) FROM contacts) || ', enquiries ' || (SELECT count(*) FROM enquiries) || ', past 24 months by their own record ' || (SELECT count(*) FROM contacts WHERE erased_at IS NULL AND merged_into_id IS NULL AND coalesce(last_contact_at, created_at) < '$CUT')"; }
for s in 0.02 0.04 0.06 0.08 0.1; do n=tenx_writes_s${s#0.}; fill $n $s > /dev/null 2>&1 || exit 1; size $n; whole $n now 400s; whole $n fence 100s; whole $n fence 100s; dropdb $n; done
for s in 0.2 0.3 0.4; do [ $SECONDS -lt 850 ] || { say "no time for size $s"; break; }; n=tenx_writes_s${s#0.}; fill $n $s > /dev/null 2>&1 || exit 1; size $n; whole $n fence 330s; dropdb $n; done
exit 0
