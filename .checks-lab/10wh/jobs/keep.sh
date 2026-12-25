#!/usr/bin/env bash
# What stays in memory after leaving and coming back ten times (new planner; and the old one's hall, whose pictures and shapes were not weighed before), what it does at rest, then the
# same acts four times slower.
HERE="$(cd "$(dirname "$0")" && pwd)"; source "$HERE/../lab.sh"; source "$HERE/../studio.sh"; HERE="$S/old/jobs"; source "$S/old/job-common.sh"; UNTIL=1290
nproc; free -m | sed -n 2p; timed chromium_in || exit 1; serve || exit 1; try_one || exit 1
# Memory does not depend on the clock: the old planner's site is made meanwhile.
( db_up && small && createdb -T tenx_small tenx_planner && node "$S/old/seed.mjs" > "$LAB/seed.sql" && psql -q -X -d tenx_planner -v ON_ERROR_STOP=1 -f "$LAB/seed.sql" && maps base "$TENX_TREE" && touch "$LAB/old-made" ) > "$LAB/logs/old-made.log" 2>&1 & MADE=$!
timed timeout 420 node "$S/keep.mjs" --label=rooms --plan=dinner:195 --parts=rooms --rounds=10 --snapshot
wait $MADE
if [ -e "$LAB/old-made" ]; then
  ( stack tenx_planner 3630 --web=https://site.localhost:5701 && up base "$TENX_TREE" 5701 3630 && timed timeout 330 node "$S/old/bench.mjs" --site=https://site.localhost:5701 --db=tenx_planner --label=old-hall --plans=a1:231 --parts=memory --rounds=5 --weigh ) > "$LAB/logs/old-hall.log" 2>&1 & OLD=$!
else say "the old planner's site was not made"; tail -15 "$LAB/logs/old-made.log"; OLD=; fi
timed timeout 420 node "$S/look.mjs" --label=look --plan=theatre:229 --sites=http://127.0.0.1:5700,http://127.0.0.1:5702 > "$LAB/logs/look.log" 2>&1 & LOOK=$!
timed timeout 300 node "$S/keep.mjs" --label=page --plan=dinner:195 --parts=page --rounds=4
wait $LOOK; cut -c1-1200 "$LAB/logs/look.log"
[ -n "$OLD" ] && wait $OLD; tail -30 "$LAB/logs/old-hall.log" 2> /dev/null | cut -c1-900
timed timeout 330 node "$S/keep.mjs" --label=rest --plan=dinner:195 --parts=rest
slow() { [ "$(LEFT)" -gt 90 ] && timed timeout "$(LEFT)" node "$S/acts.mjs" --site=http://127.0.0.1:$1 --label="slow-$2-${3/:/-}" --plans=$3 --cpu=4 --repeat=2 --quick; }
slow 5700 now theatre:229; slow 5700 now dinner:195; slow 5702 mend theatre:229
true
