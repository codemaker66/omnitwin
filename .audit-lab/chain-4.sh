#!/usr/bin/env bash
# The repository's own browser cases that meet the event-day board, its queue on the device and the hallkeeper's
# sheet, as its CI shards run them. Clean: every step exits 0.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 40 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/button-action-audit.spec.ts e2e/event-day-offline.spec.ts e2e/keyboard-focus-performance.spec.ts e2e/mission-control.spec.ts e2e/operational-state-visual-performance.spec.ts e2e/sspp-hardening.spec.ts e2e/hallkeeper.spec.ts e2e/day-board.spec.ts e2e/living-timetable-offline-steps.spec.ts
told specs
