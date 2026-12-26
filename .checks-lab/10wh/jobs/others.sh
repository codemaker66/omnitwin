#!/usr/bin/env bash
# The same question to Safari's engine and to Chrome: do the words go there, with the typefaces at once, late, and on a second visit?
source "$(dirname "$0")/../lab.sh"; WAYS=(G); source "$LAB/pub/common.sh"
engines chromium webkit & c=$!; timed site_build G || exit 1; wait $c || exit 1; serve webkit chromium
for e in webkit chromium; do
  film $e G a 12 390 & a=$!; film $e G b 12 390 --faces=late & b=$!; film $e G c 12 390 --visit=second & d=$!; wait $a $b $d; say "$e 390"
  film $e G a 12 1024 & a=$!; film $e G b 12 1024 --faces=late & b=$!; wait $a $b; say "$e 1024"
done
node "$LAB/pub/tell.mjs" "$LAB/results/faces"; rm -rf "$LAB"/results/faces/films-*; true
