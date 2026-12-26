#!/usr/bin/env bash
# Why does the second visit's document come late? What waits on the line when it is asked for; the site as it was, shut as early as the new one; and the gate's own forty-two goes, each begun on a silent line.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
source "$LAB/pub/common.sh"
for d in oldphone phone; do
  wire lab $(line_for $d); sooner=$([ $d = oldphone ] && echo 2250 || echo 2400)
  for n in 1 2 3; do look before $d first,again $n shut-before-3000; look after $d first,again $n shut-after-3000; look before $d first,again $n shut-before-$sooner --settle=$sooner; done
done; say "what waits on the line"
for d in oldphone phone office; do
  wire lab $(line_for $d); for n in 1 2 3 4 5 6 7; do for v in $(turns $n before after); do look $v $d first,again $n $v --gap=silent; done; done; say "the seven goes of $d, each on a silent line"
done
node "$LAB/pub/line-sum.mjs" "$LAB/results"; node "$LAB/pub/sum.mjs" "$LAB/results"
true
