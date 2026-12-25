#!/usr/bin/env bash
# The pages a client opens from a link, part one: a proposal (an ordinary one, a long one, an accepted one), first visit and again, on three lines; with nothing waiting in a chain; and with the line gone at the worst moment.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/both.sh"
prepare || exit 1
wide; for l in proposal proposal-long proposal-accepted; do cover $l; done; say "covered"
wire out $(line_for oldphone)
for n in 1 2 3 4 5; do
  for l in proposal proposal-long proposal-accepted; do look $l oldphone first,again $n $l; done
  if [ $n = 1 ]; then for l in proposal proposal-long; do node "$LAB/pub/early.mjs" "$LAB/results/visit-$l-oldphone.1.json" "$LAB/results/early-$l.js"; done; node "$LAB/pub/early.mjs" "$LAB/results/visit-proposal-oldphone.1.json" "$LAB/results/code-proposal.js" code; fi
  left 900 && look proposal oldphone first $n proposal-early "--inject=$LAB/results/early-proposal.js"
  left 900 && look proposal oldphone first $n proposal-codeahead "--inject=$LAB/results/code-proposal.js"
  left 900 && look proposal oldphone first $n proposal-nofonts "--refuse=*.woff2"
done
say "old phone done"
for n in 1 2; do for d in 15000 45000; do left 1020 && dropped proposal $n $d; done; done
wire out $(line_for oldphone); say "dropped lines done"
for d in phone office; do wire out $(line_for $d); for n in 1 2 3; do for l in proposal proposal-long; do left 1140 && look $l $d first,again $n $l; done; done; done
say "in all"; node "$LAB/pub/sum.mjs" "$LAB/results"
true
