#!/usr/bin/env bash
# The mend against the page without it, in Firefox: is any word gone as the page takes over? First visit and second, the typefaces at once, late and never, and a browser that says it is on Windows.
source "$(dirname "$0")/../lab.sh"; WAYS=(G K); source "$LAB/pub/common.sh"
engines chromium firefox & c=$!; timed second_tree K mend.patch || exit 1
(timed site_build G) & g=$!; TENX_TREE="$TREES/K" timed site_build K || exit 1; wait $g || exit 1; wait $c || exit 1; serve firefox
film firefox K a 12 390 & x=$!; film firefox K b 12 390 --visit=second & y=$!; film firefox G a 12 390 & z=$!; wait $x $y $z; say "390"
film firefox K a 12 1024 & x=$!; film firefox K b 12 1024 --visit=second & y=$!; film firefox G a 12 1024 & z=$!; wait $x $y $z; say "1024"
film firefox K a 12 390 --faces=late & x=$!; film firefox G a 12 390 --faces=late & y=$!; film firefox K b 12 390 --faces=never & z=$!; wait $x $y $z; say "late and never"
film firefox K a 12 390 --as=windows & x=$!; film firefox K b 12 390 --as=windows --visit=second & y=$!; film firefox G a 12 390 --as=windows --visit=second & z=$!; wait $x $y $z; say "as on Windows"
node "$LAB/pub/tell.mjs" "$LAB/results/faces"; rm -rf "$LAB"/results/faces/films-*; true
