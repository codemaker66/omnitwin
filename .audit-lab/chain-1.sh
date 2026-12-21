#!/usr/bin/env bash
# The Reception Room's resolve case on the candidate: first among the browser cases in the order that failed it (it is
# the fiftieth of fifty-six and the first to use the capture browser), then ten times on its own, then the reduced-motion
# case that shares its fixture. No retries, so a try that fails counts. Every step exits 0.
set -u
. .audit-lab/lib.sh
BASE=3fad951fbd52be2b59fac32516a9876e9b42a28d
RESOLVE=packages/web/e2e/plan-room-resolve.spec.ts
FIXTURE=packages/web/e2e/support/staged-reception.ts
CASE="linework first, accessible progress"
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
figures() { while IFS= read -r line; do lab_note "$1: $line"; done < <(node .audit-lab/paint-figures.mjs "$LAB_OUT/logs/$LAB_CHAIN-$2.log" | cut -c1-400); }

lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_note "the candidate in the order that failed the case, no retries: must exit 0, the case's first paint in the page below its fifteen seconds"
lab_step candidate-in-the-failing-order - . bash .audit-lab/browser-run.sh candidate-failing-order e2e/editor-mobile-shell.spec.ts e2e/editor.spec.ts e2e/editor-interactions.spec.ts e2e/plan-room-runtime-default.spec.ts e2e/plan-room-resolve.spec.ts --retries=0
told candidate-failing-order
figures candidate-failing-order candidate-in-the-failing-order
lab_note "the candidate's case ten times on its own, no retries: must exit 0 ten times, the page's own requests answered under the emulated latency and the limit begun with the first chunk each time"
lab_step candidate-case-ten-times - . bash .audit-lab/browser-run.sh candidate-ten e2e/plan-room-resolve.spec.ts --grep "$CASE" --repeat-each=10 --retries=0
told candidate-ten
figures candidate-ten candidate-case-ten-times
lab_note "the reduced-motion case, which shares the staged fixture: must exit 0"
lab_step candidate-reduced-motion-case - . bash .audit-lab/browser-run.sh candidate-reduced-motion e2e/plan-room-resolve-reduced-motion.spec.ts --retries=0
told candidate-reduced-motion
