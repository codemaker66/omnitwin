#!/usr/bin/env bash
# Finding a client at an ordinary busy venue, and at a small one: the code and database before this change and after it, turn about on one machine, at the live distance to the database and with none.
source "$(dirname "$0")/../lab.sh"; source "$LAB/venues.sh"
nproc; free -m | sed -n 2p
timed db_up || exit 1; timed small || exit 1
timed second_tree before before.patch || exit 1
without_indexes tenx_small || exit 1; failed=0
LIVE="--delay=11 --connect=37 --prod-pool"
timed fill tenx_busy 0.1 || exit 1; timed with_indexes tenx_busy || exit 1
timed fill tenx_little 0.01 || exit 1; timed with_indexes tenx_little || exit 1
two tenx_little $LIVE || exit 1; clock tenx_little small-live few 9; down
two tenx_busy $LIVE || exit 1; clock tenx_busy busy-live words 20; clock tenx_busy busy-live lookups 8; crowd tenx_busy busy-live 6 1500; down
two tenx_busy || exit 1; clock tenx_busy busy-near words 20; down
compiler tenx_busy on || exit 1; two tenx_busy $LIVE || exit 1; clock_told tenx_busy busy-jit few 9; down; compiler tenx_busy off
[ $failed -eq 0 ] && echo "CLOCKS all ran, and no word is slower beyond the spread" || echo "CLOCKS FAILED"; exit $failed
