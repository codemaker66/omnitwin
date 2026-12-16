#!/usr/bin/env bash
# The repository's own browser cases on this candidate, as its CI shards run them. Clean: every step exits 0.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 40 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/accessibility-route-audit.spec.ts e2e/button-action-audit.spec.ts e2e/dashboard-state-visual-performance.spec.ts e2e/enquiries-list-paging.spec.ts e2e/keyboard-focus-performance.spec.ts e2e/operational-state-visual-performance.spec.ts e2e/pipeline-desk.spec.ts e2e/proposals-desk.spec.ts e2e/sspp-hardening.spec.ts e2e/staff-review.spec.ts
told specs
