#!/usr/bin/env bash
# The repository's own browser cases on this candidate, as its CI shards run them. Clean: every step exits 0.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/diary-timetable.spec.ts e2e/day-board.spec.ts e2e/living-timetable-slot.spec.ts e2e/living-timetable-offline-steps.spec.ts e2e/enquiries-diary-answer.spec.ts e2e/enquiries-hand-offs.spec.ts
told specs
