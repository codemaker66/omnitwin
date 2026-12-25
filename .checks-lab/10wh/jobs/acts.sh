#!/usr/bin/env bash
# The new planner's everyday acts with 22 to 1,001 pieces at this machine's own pace; the same with the candidate mend beside it.
HERE="$(cd "$(dirname "$0")" && pwd)"; source "$HERE/../lab.sh"; source "$HERE/../studio.sh"; UNTIL=1290
nproc; timed chromium_in || exit 1; serve || exit 1; try_one || exit 1
one() { # one <now|mend> <plan> [more options]
  local how=$1 p=$2; shift 2; [ "$(LEFT)" -gt 70 ] || { say "no time left for $how $p"; return; }
  local site=http://127.0.0.1:5700; [ "$how" = mend ] && site=http://127.0.0.1:5702
  timed timeout "$(( $(LEFT) < 240 ? $(LEFT) : 240 ))" node "$S/acts.mjs" --site=$site --label="acts-$how-${p/:/-}" --plans=$p "$@"
}
one now theatre:229 --profile --shot
one mend theatre:229 --quick --repeat=2
one now dinner:195 --profile --shot
one mend dinner:195 --quick --repeat=2
one now theatre:1001 --profile --repeat=2
one mend theatre:1001 --quick --repeat=2
one now dinner:1001 --profile --repeat=2
one now dinner:22 --repeat=2
one now theatre:495 --repeat=2
one now dinner:495 --repeat=2
one now dinner:253 --repeat=2
curl -s http://127.0.0.1:5700/__missed; echo
true
