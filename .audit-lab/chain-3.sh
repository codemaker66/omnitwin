#!/usr/bin/env bash
# The When ribbon in Chromium (a lab stage: the real ribbon in the planner's own box for it, the API answered in the
# page, a price on its foot): chain 3. The foot at 1280, 1366, 1536 and 1920 px, and the keys after an answer to the
# Doors line given from the keyboard (Tab and Enter on each button, Escape on "Leave it"). Each step keeps its stills in
# a folder of its own under stills/.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
SPEC=e2e/zz-lab-ribbon-foot.spec.ts
stage() {
  lab_probe zz-lab-ribbon-stage.html packages/web/zz-lab-ribbon-stage.html
  lab_probe zz-lab-ribbon-stage.tsx packages/web/src/zz-lab-ribbon-stage.tsx
  lab_probe zz-lab-ribbon-foot.spec.ts packages/web/$SPEC
}
outcomes() {
  while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" 2>/dev/null | cut -c1-330)
}
lab_step browser-setup - . bash .audit-lab/browser-setup.sh

# The candidate, the whole spec: exits 0, 7 passed (four widths of the foot, three ways of answering). Stills in
# stills/candidate/.
stage
lab_step browser-ribbon-candidate - . env RIBBON_STILLS=candidate bash .audit-lab/browser-run.sh candidate $SPEC
outcomes candidate
# The foot as it was: exits 1, the 1280, 1366 and 1536 px cases failing ("it runs past the ribbon"), 1920 passing.
# Stills in stills/as-it-was/.
stage
lab_step browser-ribbon-foot-as-it-was foot-questions-last-and-unwrapped . env RIBBON_STILLS=as-it-was bash .audit-lab/browser-run.sh foot-as-it-was $SPEC -g "lie inside it"
outcomes foot-as-it-was
# The keys after an answer with the focus left to the bar: exits 1, the three ways failing at toBeFocused (the bar has it).
stage
lab_step browser-keys-to-the-bar doors-answer-gives-the-keys-to-the-bar . env RIBBON_STILLS=keys-to-the-bar bash .audit-lab/browser-run.sh keys-to-the-bar $SPEC -g "answered from the keys"
outcomes keys-to-the-bar
# The rule as it was on the last run (the planner's record of the last input), with real key presses: Tab and Enter
# reach the planner's listener, so by reading this exits 0, 3 passed: the last run's rule held in Chromium for a person
# at the keyboard, and what failed there was the component case's click, which no key the planner heard preceded.
stage
lab_step browser-keys-by-the-last-input answer-goes-by-the-planners-last-input . env RIBBON_STILLS=by-the-last-input bash .audit-lab/browser-run.sh by-the-last-input $SPEC -g "answered from the keys"
outcomes by-the-last-input
