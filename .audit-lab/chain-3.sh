#!/usr/bin/env bash
# The repository's own browser cases that carry, nudge, turn, place or pick a piece, open the 2D plan, or say a
# save's state, on the candidate. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/editor-interactions.spec.ts e2e/editor.spec.ts e2e/planner-touch-arbiter.spec.ts e2e/plan-tool-pill.spec.ts e2e/editor-mobile-shell.spec.ts e2e/public-config-flow.spec.ts e2e/planner-held-notes.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/specs/outcomes.txt" | cut -c1-330)
