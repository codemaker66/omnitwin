#!/usr/bin/env bash
# The gate once more on the finished change with its last mend, "usable no later than before": six cells, seven goes each, before and after in turns, every visit begun on a silent line.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
source "$LAB/pub/common.sh"
for d in oldphone phone office; do
  wire lab $(line_for $d); for n in 1 2 3 4 5 6 7; do for v in $(turns $n before after); do look $v $d first,again $n $v --gap=silent; done; done; say "the seven goes of $d, each on a silent line"
done
node "$LAB/pub/sum.mjs" "$LAB/results"
true
