#!/usr/bin/env bash
# The repository's own browser cases that open the planner in the 3D Grand Hall and work in it by mouse and by
# touch, on a phone's screen and a desk's. Every step exits 0.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-planner-in-the-hall - . bash .audit-lab/browser-run.sh planner-in-the-hall e2e/editor-mobile-shell.spec.ts e2e/editor.spec.ts e2e/editor-interactions.spec.ts e2e/plan-room-runtime-default.spec.ts e2e/plan-room-resolve.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/planner-in-the-hall/outcomes.txt" | cut -c1-330)
