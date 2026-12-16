#!/usr/bin/env bash
# The repository's own browser cases that switch to the 2D plan, three times over, no retries; and those that
# open a layout and draw, fly to a viewpoint or label a piece, as its CI shards run them. Every step exits 0.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step plan-view-specs-three-times - . bash .audit-lab/browser-run.sh plan-view e2e/plan-room-resolve.spec.ts e2e/public-config-flow.spec.ts --repeat-each=3 --retries=0
told plan-view
lab_step layout-specs - . bash .audit-lab/browser-run.sh layout e2e/editor-interactions.spec.ts e2e/planner-held-notes.spec.ts
told layout
