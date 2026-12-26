#!/usr/bin/env bash
# The gate on the finished change, "usable no later than before": six cells, seven goes each, before and after in turns, every visit begun on a silent line. And who comes back within half a second on the old phone:
# the site as it was, the same shut just as soon as the new one, and the new one. And Chrome's own trace of the second visit in the office.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
source "$LAB/pub/common.sh"
for d in oldphone phone office; do
  wire lab $(line_for $d); for n in 1 2 3 4 5 6 7; do for v in $(turns $n before after); do look $v $d first,again $n $v --gap=silent; done; done; say "the seven goes of $d, each on a silent line"
done
node "$LAB/pub/sum.mjs" "$LAB/results"
wire lab $(line_for oldphone)
for n in 1 2 3; do look before oldphone first,again $n shut-before-3000; look after oldphone first,again $n shut-after-3000; look before oldphone first,again $n shut-before-1900 --settle=1900; done; say "who comes back at once"
mkdir -p "$LAB/traces"; wire lab $(line_for office)
for n in 1 2 3; do for v in $(turns $n before after); do look $v office first,again $n trace-$v --gap=silent "--trace=$LAB/traces/$v-$n.json"; node "$LAB/pub/trace-sum.mjs" "$LAB/traces/$v-$n.json" "$LAB/results/visit-trace-$v-office.$n.json" "$v office $n"; [ $n = 1 ] && gzip -c "$LAB/traces/$v-1.json" > "$LAB/results/trace-$v-office.json.gz"; rm -f "$LAB/traces/$v-$n.json"; done; done; say "the traces"
node "$LAB/pub/line-sum.mjs" "$LAB/results" | grep shut-; node "$LAB/pub/sum.mjs" "$LAB/results" shut- | grep -v GATE; node "$LAB/pub/sum.mjs" "$LAB/results" trace- | grep -v GATE
true
