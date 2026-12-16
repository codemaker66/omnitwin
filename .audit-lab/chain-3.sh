#!/usr/bin/env bash
# The repository's own browser cases that take up the tape, hold or pick a piece, open the 2D view or switch
# views, on the candidate. Every step exits 0.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/plan-tool-pill.spec.ts e2e/editor-interactions.spec.ts e2e/editor-mobile-shell.spec.ts e2e/editor.spec.ts e2e/public-config-flow.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/specs/outcomes.txt" | cut -c1-330)
