#!/usr/bin/env bash
# The new browser case with one line of the notices' style changed at a time: it must fail each time.
set -u
CSS=packages/web/src/components/editor
missed=0
try() { # <name> <file> <from> <to>
  cp "$CSS/$2" "$RUNNER_TEMP/kept.css"
  node -e 'const fs=require("fs");const [,f,a,b]=process.argv;const t=fs.readFileSync(f,"utf8");if(t.split(a).length!==2){console.error("not once: "+a);process.exit(3);}fs.writeFileSync(f,t.replace(a,()=>b));' "$CSS/$2" "$3" "$4" || { echo "$1 unclear the text is not there once" >> "$LAB_OUT/results-$PART.txt"; missed=1; return; }
  if SPECS="planner-work-survives" bash .checks-lab/e2e.sh "$1" -g "only Keep mine replaces it"; then echo "$1 SURVIVED the browser case" >> "$LAB_OUT/results-$PART.txt"; missed=1; else echo "$1 killed by the browser case" >> "$LAB_OUT/results-$PART.txt"; fi
  cp "$RUNNER_TEMP/kept.css" "$CSS/$2"
}
try choice-under-the-review-panel SaveClashNotice.css "z-index: 61;" "z-index: 40;"
try failure-under-the-review-panel SaveErrorToast.css "z-index: 61;" ""
try failure-not-the-screens-width SaveErrorToast.css "max-width: none;" ""
try failure-keys-beside-the-words SaveErrorToast.css "flex: 1 0 100%;" ""
exit $missed
