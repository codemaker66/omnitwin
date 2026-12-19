#!/usr/bin/env bash
# The When ribbon in Chromium (a lab stage: the real ribbon in the planner's box for it, with the planner's style
# sheets and the app's reset, the API answered in the page, a price on its foot, the Inter face loaded and checked, a
# stand-in for the room behind it): chain 4. At 1280, 1366, 1536 and 1920 px: the foot at rest; the legend and the
# price as shown at rest, while saving and while a price is worked out; a confirmed booking moved with the mouse held
# on the lower part of Live, of the bar and of Clear-down; a provisional one's "Confirm it" and its Undo on offer. At
# 1280, 1366, 1920 and 1180 px: a second press after each of six answers given with the mouse. And the keys after an
# answer to the Doors line. Each step keeps its stills in stills/<step>/ and its figures in figures/<step>.txt.
set -u
. .audit-lab/lib.sh
. .audit-lab/browser-steps.sh
lab_step browser-setup - . bash .audit-lab/browser-setup.sh

# The candidate, the whole spec: exits 0, 25 passed.
stage
lab_step browser-ribbon-candidate - . env RIBBON_STILLS=candidate bash .audit-lab/browser-run.sh candidate $SPEC
outcomes candidate
# The foot's order of giving way as on the head before: exits 1, failing at 1280 and 1366 px ("Clear-down 22:30" is not
# shown whole, and at 1280 px the price's amount); 1920 passes; 1536 by my reading fails only while saving, if at all.
stage
lab_step browser-legend-gives-way-with-the-price legend-gives-way-with-the-price . env RIBBON_STILLS=legend-gives-way-with-the-price bash .audit-lab/browser-run.sh legend-gives-way-with-the-price $SPEC -g "marker times"
outcomes legend-gives-way-with-the-price
# The bar's question leaving the keys on the bar: exits 1, the bar's question step failing at "Move it" not focused.
stage
lab_step browser-question-keeps-the-keys-on-the-bar question-keeps-the-keys-on-the-bar . env RIBBON_STILLS=question-keeps-the-keys-on-the-bar bash .audit-lab/browser-run.sh question-keeps-the-keys-on-the-bar $SPEC -g "bar's question"
outcomes question-keeps-the-keys-on-the-bar
# The key steps on the ribbon as pushed before this push (its source and words taken as d29a82bf3 has them): exits 1, 5
# failed: the bar's question leaves the focus on the bar, the Doors line leaves it on Live with its choices unspoken,
# and with the keyboard on "Leave it" the planner's key still runs.
stage
lab_old d29a82bf3cd6ec9003556b0547203652708e8009 packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step browser-keys-before - . env RIBBON_STILLS=keys-before bash .audit-lab/browser-run.sh keys-before $SPEC -g "bar's question|answered from the keys|leaves the planner its keys"
outcomes keys-before
# The working line without its floor: exits 1. At 1280 px, the provisional booking while saving, "Saving phases…" has no
# box at all (its wait fails); at 1366 px it keeps its mark and no word ("shows no word"); 1536 and 1920 pass.
stage
lab_step browser-working-line-without-a-floor working-line-without-a-floor . env RIBBON_STILLS=working-line-without-a-floor bash .audit-lab/browser-run.sh working-line-without-a-floor $SPEC -g "marker times"
outcomes working-line-without-a-floor
# Answers as on the head before (no kept place, no wait for the mouse): exits 1, 4 failed. Above 1200 px a second press
# closes the ribbon (the "Booking time" row has come under the pointer); at 1180 px it reaches the room.
stage
lab_step browser-answers-as-before answers-as-before . env RIBBON_STILLS=answers-as-before bash .audit-lab/browser-run.sh answers-as-before $SPEC -g "a second press"
outcomes answers-as-before
# The foot at rest and the legend as shown, on the default branch's style sheets, for their figures.
stage
lab_old $MASTER $SHEETS
lab_step browser-rest-on-the-default-sheets - . env RIBBON_STILLS=rest-on-the-default-sheets bash .audit-lab/browser-run.sh rest-on-the-default-sheets $SPEC -g "the foot is one row|marker times"
outcomes rest-on-the-default-sheets
# The confirmed booking's lines on the default branch's style sheets, with the questions in the foot as there, for
# their figures.
stage
lab_old $MASTER $SHEETS
lab_step browser-lines-on-the-default-sheets questions-in-the-foot-markup . env RIBBON_STILLS=lines-on-the-default-sheets bash .audit-lab/browser-run.sh lines-on-the-default-sheets $SPEC -g "moved with the mouse"
outcomes lines-on-the-default-sheets
