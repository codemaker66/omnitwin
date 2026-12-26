#!/usr/bin/env bash
# Why do the words go as the page takes over in Firefox? The typefaces at once, never, already there; and a browser that says it is on Windows.
source "$(dirname "$0")/../lab.sh"; WAYS=(G); source "$LAB/pub/common.sh"
engines chromium firefox & c=$!; timed site_build G || exit 1; wait $c || exit 1; serve firefox
film firefox G a 12 390 & a=$!; film firefox G b 12 390 --faces=never & b=$!; film firefox G c 12 390 --visit=second & d=$!; wait $a $b $d; say "one"
film firefox G a 12 390 --as=windows & a=$!; film firefox G b 12 390 --as=windows --visit=second & b=$!; film firefox G c 12 390 --faces=late & d=$!; wait $a $b $d; say "two"
node "$LAB/pub/tell.mjs" "$LAB/results/faces"; rm -rf "$LAB"/results/faces/films-*; true
