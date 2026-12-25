#!/usr/bin/env bash
# The pages a client opens from a link, part two: a plan through a view-only link (60 and 400 pieces), a supplier's brief, the client's own home and event.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/both.sh"
prepare || exit 1
wide; for l in plan-60 plan-400 supplier client-home client-event; do cover $l; done; say "covered"
wire out $(line_for oldphone)
for n in 1 2 3 4 5; do
  for l in plan-60 plan-400 supplier; do look $l oldphone first,again $n $l; done
  [ $n -le 3 ] && for l in client-home client-event; do left 900 && look $l oldphone first,again $n $l; done
  if [ $n = 1 ]; then for l in plan-400 supplier; do node "$LAB/pub/early.mjs" "$LAB/results/visit-$l-oldphone.1.json" "$LAB/results/early-$l.js"; done; fi
  for l in plan-400 supplier; do left 900 && look $l oldphone first $n $l-early "--inject=$LAB/results/early-$l.js"; done
done
say "old phone done"
for l in plan-400 supplier client-event; do left 1020 && dropped $l 1 45000; done; for l in plan-400 supplier; do left 1020 && dropped $l 1 15000; done
wire out $(line_for oldphone); say "dropped lines done"
for d in phone office; do wire out $(line_for $d); for n in 1 2 3; do for l in plan-60 plan-400 supplier client-event; do left 1140 && look $l $d first,again $n $l; done; done; done
say "in all"; node "$LAB/pub/sum.mjs" "$LAB/results"
true
