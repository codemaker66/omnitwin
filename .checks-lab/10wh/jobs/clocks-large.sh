#!/usr/bin/env bash
# Finding a client at a very large venue, after ten years: before this change and after it, turn about on one machine, at the live distance to the database and with none; and how many rows are read.
source "$(dirname "$0")/../lab.sh"; source "$LAB/venues.sh"
nproc; free -m | sed -n 2p
timed db_up || exit 1; timed small || exit 1
timed second_tree before before.patch || exit 1
without_indexes tenx_small || exit 1; failed=0
LIVE="--delay=11 --connect=37 --prod-pool"
timed fill tenx_huge 1.0 || exit 1; timed with_indexes tenx_huge || exit 1
two tenx_huge $LIVE || exit 1; clock tenx_huge huge-live words 8; crowd tenx_huge huge-live 4 6000; clock tenx_huge huge-live lookups 5; down
two tenx_huge || exit 1; clock tenx_huge huge-near words 8; down
compiler tenx_huge on || exit 1; two tenx_huge $LIVE || exit 1; clock_told tenx_huge huge-jit few 5; down; compiler tenx_huge off
# The rows that a client's file and a search read: before, before with the four indexes alone, after.
rows() { (cd "$1/packages/api" && timed timeout 150 node --import tsx "$LAB/scans.mjs" --db="$2" --stages="$3" --only="$4" --show=20000) || failed=1; }
for page in file search; do echo "ROWS before, $page"; rows "$TREES/before" tenx_huge today,four "$page"; echo "ROWS after, $page"; rows "$GITHUB_WORKSPACE" tenx_huge_ix four "$page"; done
[ $failed -eq 0 ] && echo "CLOCKS all ran, and no word is slower beyond the spread" || echo "CLOCKS FAILED"; exit $failed
