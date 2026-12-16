#!/usr/bin/env bash
# The When ribbon merged with the default branch as it now stands: chain 2, the ribbon itself in Chromium (a lab stage:
# the real ribbon in the planner's own box for it, the API answered in the page, a price on its foot) at 1280, 1366,
# 1536 and 1920 px. The line that asks for Doors, "Move it" and an error sentence lie inside the ribbon and take a
# press; stills of each go to the run's stills/ folder. Every step exits 0; the foot step with 4 passed.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_probe zz-lab-ribbon-stage.html packages/web/zz-lab-ribbon-stage.html
lab_probe zz-lab-ribbon-stage.tsx packages/web/src/zz-lab-ribbon-stage.tsx
lab_probe zz-lab-ribbon-foot.spec.ts packages/web/e2e/zz-lab-ribbon-foot.spec.ts
lab_step browser-ribbon-foot - . bash .audit-lab/browser-run.sh ribbon-foot e2e/zz-lab-ribbon-foot.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/ribbon-foot/outcomes.txt" 2>/dev/null | cut -c1-330)
