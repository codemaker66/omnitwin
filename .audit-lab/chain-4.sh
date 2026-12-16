#!/usr/bin/env bash
# The When ribbon in Chromium (a lab stage: the real ribbon in the planner's box for it, with the planner's style
# sheets and the app's reset, the API answered in the page, a price on its foot, the Inter face loaded and checked):
# chain 4. At 1280, 1366, 1536 and 1920 px: the foot at rest; a confirmed booking moved with the mouse held on the lower
# part of Live, of the bar and of Clear-down; a provisional one's "Confirm it" and its Undo on offer; and the keys after
# an answer to the Doors line. Each step keeps its stills in stills/<step>/ and its figures in figures/<step>.txt.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
SPEC=e2e/zz-lab-ribbon-foot.spec.ts
MASTER=a9e57be6ab295bfd9f9839c73ae9ea6850c752dc
SHEETS="packages/web/src/components/editor/cockpit/when-ribbon.css packages/web/src/components/editor/cockpit/ReferenceViewer.css"
stage() {
  lab_probe zz-lab-ribbon-stage.html packages/web/zz-lab-ribbon-stage.html
  lab_probe zz-lab-ribbon-stage.tsx packages/web/src/zz-lab-ribbon-stage.tsx
  lab_probe zz-lab-ribbon-foot.spec.ts packages/web/$SPEC
}
outcomes() {
  while IFS= read -r line; do lab_note "$line"; done < <(head -n 16 "$LAB_OUT/browser/$1/outcomes.txt" 2>/dev/null | cut -c1-330)
}
lab_step browser-setup - . bash .audit-lab/browser-setup.sh

# The candidate, the whole spec: exits 0, 15 passed.
stage
lab_step browser-ribbon-candidate - . env RIBBON_STILLS=candidate bash .audit-lab/browser-run.sh candidate $SPEC
outcomes candidate
# The arrangement as it was on the head before (the questions first in a wrapping foot, the open box as wide as its
# words): exits 1. The confirmed booking fails at all four widths, the strip moving when the line opens; the
# provisional one at least at 1280, 1366 and 1536.
stage
lab_step browser-questions-in-the-foot-as-before questions-in-the-foot-as-before . env RIBBON_STILLS=questions-in-the-foot-as-before bash .audit-lab/browser-run.sh questions-in-the-foot-as-before $SPEC -g "moved with the mouse|provisional booking:"
outcomes questions-in-the-foot-as-before
# The foot wrapping again: exits 1, the foot at rest more than one row at all four widths (at 1920 px the provisional
# booking's).
stage
lab_step browser-foot-wraps-again foot-wraps-again . env RIBBON_STILLS=foot-wraps-again bash .audit-lab/browser-run.sh foot-wraps-again $SPEC -g "at rest"
outcomes foot-wraps-again
# The foot growing to the working mark: exits 1, at all four widths "undo on offer: the strip moved 8 px".
stage
lab_step browser-foot-grows-with-its-work foot-grows-with-its-work . env RIBBON_STILLS=foot-grows-with-its-work bash .audit-lab/browser-run.sh foot-grows-with-its-work $SPEC -g "provisional booking:"
outcomes foot-grows-with-its-work
# The foot at rest on the default branch's style sheets, for its figures.
stage
lab_old $MASTER $SHEETS
lab_step browser-rest-on-the-default-sheets - . env RIBBON_STILLS=rest-on-the-default-sheets bash .audit-lab/browser-run.sh rest-on-the-default-sheets $SPEC -g "at rest"
outcomes rest-on-the-default-sheets
# The confirmed booking's lines on the default branch's style sheets, with the questions in the foot as there, for
# their figures.
stage
lab_old $MASTER $SHEETS
lab_step browser-lines-on-the-default-sheets questions-in-the-foot-markup . env RIBBON_STILLS=lines-on-the-default-sheets bash .audit-lab/browser-run.sh lines-on-the-default-sheets $SPEC -g "moved with the mouse"
outcomes lines-on-the-default-sheets
