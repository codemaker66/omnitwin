#!/usr/bin/env bash
# The sales desks' notices, chain 2: three long notices that stay, on a phone's screen, in a real browser on the
# development server: stills of the stack and of it scrolled to its last notice; the same with the stack's height
# limit planted away; then the repository's own browser cases of the Pipeline and Reviews desks and the two audits
# that press every button and check every route. Every step exits 0 but the planted one.
set -u
. .audit-lab/lib.sh
STILL=packages/web/e2e/zz-lab-notices-still.spec.ts
lab_note "the change: every step exits 0"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_probe notices-still.spec.ts "$STILL"
lab_step notices-on-a-phone - . bash .audit-lab/browser-run.sh notices e2e/zz-lab-notices-still.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 6 "$LAB_OUT/browser/notices/outcomes.txt" | cut -c1-330)
lab_note "the stills: notices-phone-top.png and notices-phone-scrolled.png in the run's artifact"
lab_note "the stack's height limit planted away: the step must fail, the stack running past the screen"
lab_probe notices-still.spec.ts "$STILL"
lab_step notices-on-a-phone-unbounded notice-stack-unbounded . bash .audit-lab/browser-run.sh notices-unbounded e2e/zz-lab-notices-still.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 6 "$LAB_OUT/browser/notices-unbounded/outcomes.txt" | cut -c1-330)
lab_step browser-desks - . bash .audit-lab/browser-run.sh desks e2e/pipeline-desk.spec.ts e2e/reviews-desk.spec.ts e2e/staff-review.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/desks/outcomes.txt" | cut -c1-330)
lab_step browser-audits - . bash .audit-lab/browser-run.sh audits e2e/button-action-audit.spec.ts e2e/accessibility-route-audit.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/audits/outcomes.txt" | cut -c1-330)
