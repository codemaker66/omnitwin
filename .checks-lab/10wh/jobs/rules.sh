#!/usr/bin/env bash
# Each rule of the change taken out in turn; four timed test cases, fifty goes each, before and after; and what one answer costs before and after.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p
timed second_tree before before.patch || { tail -30 "$LAB"/logs/install-before.log "$LAB"/logs/types-before.log; exit 1; }
timed suites_db || exit 1
failed=0
(cd "$GITHUB_WORKSPACE/packages/api" && timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD node "$LAB/rules.mjs") || failed=1
timed node "$LAB/goes.mjs" "$TREES/before" "$GITHUB_WORKSPACE" || failed=1
timed db_up && timed small && timed fill tenx_before 0.1 && timed createdb -T tenx_before tenx_after || exit 1
timed node "$LAB/plans.mjs" tenx_after || failed=1
live="--delay=11 --connect=37 --prod-pool --clerk=20,20"
# shellcheck disable=SC2086
TENX_TREE="$TREES/before" stack tenx_before 3611 $live && stack tenx_after 3621 $live || exit 1
person=0
for name in before after after before; do
  person=$((person + 1)); [ $name = before ] && port=3611 || port=3621
  timeout 60 node "$LAB/one.mjs" $name $port $person "tenx_$name" || failed=1
done
stack_down 3611; stack_down 3621
say "done, $failed"
exit $failed
