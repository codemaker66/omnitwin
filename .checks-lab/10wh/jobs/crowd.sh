#!/usr/bin/env bash
# Offices of 3 to 50 computers with three pages each, behind one address: one change in the Diary, then two releases of the server, then everybody turns to a hidden page. The pages are today's in every run.
# First with one login on every computer: as it is, with the change, and with the change and a wider number for the team's reads (a trial). Then each computer with a login of its own.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p
timed second_tree before before.patch || { tail -30 "$LAB"/logs/install-before.log "$LAB"/logs/types-before.log; exit 1; }
timed second_tree wider wider.patch || { tail -30 "$LAB"/logs/install-wider.log "$LAB"/logs/types-wider.log; exit 1; }
timed db_up && timed small && timed fill tenx_busy 0.1 || exit 1
# One venue's team: the server holds the first 500 people of all teams, and the made-up data has two venues of 260.
psql -q -X -d tenx_busy -c "update users set clerk_id = null where clerk_id like 'user_made_up_2_%'" || exit 1
port=3700
run() { # <label> <computers> <before|after|wider> [more options]
  local name=$1 n=$2 how=$3 tree="$GITHUB_WORKSPACE"; shift 3
  [ "$how" = after ] || tree="$TREES/$how"
  createdb -T tenx_busy "tenx_$name" || return 1
  port=$((port + 20)); (TENX_TREE="$tree" node "$LAB/crowd.mjs" --db="tenx_$name" --port=$port --label="$name" --out="$LAB/results" --delay=11 --computers="$n" --pages=old --steps=edit,release,release,look "$@" > "$LAB/logs/crowd-$name.log" 2>&1) &
}
wave() { local one names=(); say "$1"; shift; for one in "$@"; do set -- $one; names+=("$1"); run "$@" || say "$1 did not start"; sleep 8; done; wait; for one in "${names[@]}"; do echo "=== $one"; cat "$LAB/logs/crowd-$one.log"; done; }
wave "one login, 10 and 5 computers" "l10_before 10 before --one-login" "l10_after 10 after --one-login" "l10_wider 10 wider --one-login" "l5_before 5 before --one-login" "l5_after 5 after --one-login" "l5_wider 5 wider --one-login"
wave "one login, 3 and 20 computers; a login each, 10 computers" "l3_before 3 before --one-login" "l3_after 3 after --one-login" "l20_before 20 before --one-login" "l20_after 20 after --one-login" "l20_wider 20 wider --one-login" "n10_before 10 before" "n10_after 10 after"
wave "a login each, 3, 5 and 20 computers" "n3_before 3 before" "n3_after 3 after" "n5_before 5 before" "n5_after 5 after" "n20_before 20 before" "n20_after 20 after"
wave "a login each, 50 computers; 20 that come back in the first moment of the new server" "n50_before 50 before" "n50_after 50 after" "n20_after_at_once 20 after --settle=0" "n20_before_at_once 20 before --settle=0"
say done
