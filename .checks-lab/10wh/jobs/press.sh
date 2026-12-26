#!/usr/bin/env bash
# What the page's main thread does on a second visit, from Chrome's own trace; what somebody can do on it: a real tap on "Log in" and on "Ask about a date" as soon as the words can be seen.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
source "$LAB/pub/common.sh"
mkdir -p "$LAB/traces"
for d in oldphone phone; do
  wire lab $(line_for $d)
  for n in 1 2; do for v in $(turns $n before after); do look $v $d first,again $n trace-$v --gap=silent "--trace=$LAB/traces/$v-$d-$n.json"; node "$LAB/pub/trace-sum.mjs" "$LAB/traces/$v-$d-$n.json" "$LAB/results/visit-trace-$v-$d.$n.json" "$v $d $n"; [ $n = 1 ] && gzip -c "$LAB/traces/$v-$d-1.json" > "$LAB/results/trace-$v-$d.json.gz"; rm -f "$LAB/traces/$v-$d-$n.json"; done; done
done; say "the traces"
for d in oldphone phone; do
  wire lab $(line_for $d); for n in 1 2 3 4 5 6 7; do for v in $(turns $n before after); do look $v $d first,login,enquire $n press-$v --gap=silent; done; done; say "the presses of $d"
done
node "$LAB/pub/press-sum.mjs" "$LAB/results"
node "$LAB/pub/sum.mjs" "$LAB/results" trace | grep -v GATE
true
