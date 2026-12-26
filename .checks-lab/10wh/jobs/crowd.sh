#!/usr/bin/env bash
# Offices of 3 to 50 computers with three pages each, behind one address, before and after the change, at the same time on one machine: a release with one change in the Diary three seconds later, a second release
# with another (from ten computers with a login each on), then two changes on a calm server. First with one login on every computer, then each computer with a login of its own. The pages are today's in every run.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p
timed second_tree before before.patch || { tail -30 "$LAB"/logs/install-before.log "$LAB"/logs/types-before.log; exit 1; }
timed db_up && timed small && timed fill tenx_busy 0.1 || exit 1
# One venue's team: the server holds the first 500 people of all teams, and the made-up data has two venues of 260.
psql -q -X -d tenx_busy -c "update users set clerk_id = null where clerk_id like 'user_made_up_2_%'" || exit 1
port=12000
run() { # <label> <computers> <before|after> [more options]
  local name=$1 n=$2 how=$3 tree="$GITHUB_WORKSPACE"; shift 3
  [ "$how" = after ] || tree="$TREES/$how"
  createdb -T tenx_busy "tenx_$name" || return 1
  port=$((port + 20)); (TENX_TREE="$tree" node "$LAB/crowd.mjs" --db="tenx_$name" --port=$port --label="$name" --out="$LAB/results" --delay=11 --computers="$n" --pages=old --steps="$STEPS" "$@" > "$LAB/logs/crowd-$name.log" 2>&1; echo "ended with $?" >> "$LAB/logs/crowd-$name.log") &
}
wave() { local one names=(); say "$1"; shift; for one in "$@"; do set -- $one; names+=("$1"); run "$@" || say "$1 did not start"; sleep 6; done; wait; for one in "${names[@]}"; do echo "=== $one"; cat "$LAB/logs/crowd-$one.log"; done; }
STEPS=release,edit
wave "one login on 3, 5, 6 and 8 computers" "l3_before 3 before --one-login" "l3_after 3 after --one-login" "l5_before 5 before --one-login" "l5_after 5 after --one-login" "l6_before 6 before --one-login" "l6_after 6 after --one-login" "l8_before 8 before --one-login" "l8_after 8 after --one-login"
wave "one login on 10 and 20 computers; a login each on 3" "l10_before 10 before --one-login" "l10_after 10 after --one-login" "l20_before 20 before --one-login" "l20_after 20 after --one-login" "n3_before 3 before" "n3_after 3 after"
STEPS=release,release,edit
wave "a login each on 10 and 20 computers, and 20 that come back in the first moment of the new server" "n10_before 10 before" "n10_after 10 after" "n20_before 20 before" "n20_after 20 after" "n20now_before 20 before --settle=0" "n20now_after 20 after --settle=0"
wave "a login each on 50 computers; one login on 10 that come back in the first moment" "n50_before 50 before" "n50_after 50 after" "l10now_before 10 before --one-login --settle=0" "l10now_after 10 after --one-login --settle=0"
node "$LAB/crowd-gate.mjs" "$LAB/results" l3 l5 l6 l8 l10 l10now l20 n3 n10 n20 n20now n50; code=$?
say done; exit $code
