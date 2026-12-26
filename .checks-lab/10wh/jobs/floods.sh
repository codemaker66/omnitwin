#!/usr/bin/env bash
# What one address can do in a minute, before and after at the same time: ten kinds of senders with a thousand reads, a thousand sign-ins on lines, or both; one person without an account for 70 s; a start without the provider; the enquiry form. Then what an office and the guests on its wifi can do in a minute.
source "$(dirname "$0")/../lab.sh"
nproc
timed second_tree before before.patch || { tail -30 "$LAB"/logs/install-before.log "$LAB"/logs/types-before.log; exit 1; }
timed db_up && timed small && timed fill tenx_busy 0.1 || exit 1
psql -q -X -d tenx_busy -c "update users set clerk_id = null where clerk_id like 'user_made_up_2_%'" -c "update venues set slug = 'trades-hall-glasgow' where id = '7a000000-0000-4000-8000-000000000001'" || exit 1
for v in f1 f2 a1 a2; do createdb -T tenx_busy "tenx_$v" || exit 1; done
OPTIONS="--clerk=298,294 --prod-pool --delay=11 --connect=90"
# shellcheck disable=SC2086
{
TENX_TREE="$TREES/before" timed stack tenx_f1 3611 $OPTIONS || exit 1
timed stack tenx_f2 3621 $OPTIONS || exit 1
TENX_TREE="$TREES/before" timed stack tenx_a1 3631 $OPTIONS --provider-away || exit 1
timed stack tenx_a2 3641 $OPTIONS --provider-away || exit 1
}
timed node "$LAB/floods.mjs" --before=3611 --after=3621 --away-before=3631 --away-after=3641 --db-before=tenx_f1 --db-after=tenx_f2 --slug=trades-hall-glasgow --out="$LAB/results"; code=$?
stack_down 3631; stack_down 3641
timed node "$LAB/guests.mjs" --before=3611 --after=3621 --db=tenx_f1 --slug=trades-hall-glasgow --out="$LAB/results"; guests=$?; [ $guests -eq 0 ] || code=$guests
stack_down 3611; stack_down 3621
[ $code -eq 0 ] || { tail -20 "$LAB"/logs/stack-3611.log "$LAB"/logs/stack-3621.log; }
exit $code
