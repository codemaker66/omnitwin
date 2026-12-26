#!/usr/bin/env bash
# The mend against the page without it, in Safari's engine and in Chrome: nothing is gone there either, and the words move no further than before as the type changes.
source "$(dirname "$0")/../lab.sh"; WAYS=(G K); source "$LAB/pub/common.sh"
engines chromium webkit & c=$!; timed second_tree K mend.patch || exit 1
(timed site_build G) & g=$!; TENX_TREE="$TREES/K" timed site_build K || exit 1; wait $g || exit 1; wait $c || exit 1; serve webkit chromium
for e in chromium webkit; do
  film $e K a 12 390 & x=$!; film $e G a 12 390 & y=$!; film $e K b 12 390 --visit=second & z=$!; wait $x $y $z; say "$e 390"
  film $e K a 12 390 --faces=late & x=$!; film $e G a 12 390 --faces=late & y=$!; film $e K b 12 390 --faces=never & z=$!; wait $x $y $z; say "$e late and never"
  film $e K a 12 1024 --faces=late & x=$!; film $e G a 12 1024 --faces=late & y=$!; film $e K b 12 1024 & z=$!; wait $x $y $z; say "$e 1024"
done
node "$LAB/pub/tell.mjs" "$LAB/results/faces"; rm -rf "$LAB"/results/faces/films-*; true
