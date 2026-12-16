#!/usr/bin/env bash
# The repository's own browser cases that open a layout, draw on it, fly into a saved viewpoint or label a
# piece, as its CI shards run them. Every step exits 0.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-planner-specs - . bash .audit-lab/browser-run.sh planner-specs e2e/editor.spec.ts e2e/editor-interactions.spec.ts e2e/planner-held-notes.spec.ts
told planner-specs
lab_step browser-button-audit - . bash .audit-lab/browser-run.sh button-audit e2e/button-action-audit.spec.ts
told button-audit
