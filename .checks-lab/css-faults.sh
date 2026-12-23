#!/usr/bin/env bash
# The two new browser cases with one line changed at a time, of the notices' style or of what saves: the case that holds it must fail each time.
# They count only where both are green with nothing changed (the-two-new-browser-cases).
set -u
SRC=packages/web/src
CSS=components/editor
missed=0
try() { # <name> <file> <from> <to> [the end of the case's title]
  cp "$SRC/$2" "$RUNNER_TEMP/kept.css"
  node -e 'const fs=require("fs");const [,f,a,b]=process.argv;const t=fs.readFileSync(f,"utf8");if(t.split(a).length!==2){console.error("not once: "+a);process.exit(3);}fs.writeFileSync(f,t.replace(a,()=>b));' "$SRC/$2" "$3" "$4" || { echo "$1 unclear the text is not there once" >> "$LAB_OUT/results-$PART.txt"; missed=1; return; }
  if SPECS="planner-work-survives" bash .checks-lab/e2e.sh "$1" -g "${5:-only Keep mine replaces it}"; then echo "$1 SURVIVED the browser case" >> "$LAB_OUT/results-$PART.txt"; missed=1; else echo "$1 killed by the browser case" >> "$LAB_OUT/results-$PART.txt"; fi
  cp "$RUNNER_TEMP/kept.css" "$SRC/$2"
}
try choice-under-the-review-panel $CSS/SaveClashNotice.css "z-index: 61;" "z-index: 40;"
try failure-under-the-review-panel $CSS/SaveErrorToast.css "z-index: 61;" ""
try failure-not-the-screens-width $CSS/SaveErrorToast.css "max-width: none;" ""
try failure-keys-beside-the-words $CSS/SaveErrorToast.css "flex: 1 0 100%;" ""
try note-under-the-review-panel $CSS/PlannerLeavingNotes.css "z-index: 61;" ""
try note-half-the-screen-wide $CSS/PlannerLeavingNotes.css "width: min(480px, calc(100vw - 32px));" ""
try door-line-over-the-keys components/planner-chrome/shell.css ".door-clear-notice__card { display: none; }" ".door-clear-notice__card { }" "v2: a move cut off by closing the tab comes back on this device, with a receipt, and saves"
try autosave-chooses-mine $CSS/EditorBridge.tsx "  if (state.saveConflict !== null) return;" "  if (state.saveConflict !== null) { void state.keepMine(isAuthenticated); return; }"
try undo-chooses-mine-in-a-browser stores/editor-store.ts $'    ...document,\n    saveConflict: conflict,' $'    ...document,\n    saveConflict: null,'
try unkept-choice-taken-as-made stores/editor-store.ts "    configRevision: clash === null ? configRevision : clash.expectedRevision," "    configRevision," "opened again asks once more"
exit $missed
