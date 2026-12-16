#!/usr/bin/env bash
# Two probes in a real browser. The 2D status bar at 640, 768 and 899 px, a still of it at each width in notes/,
# and one at 768 px with a piece selected, listing what of the bar the note panel covers (for the owner):
# on the candidate nothing in it is cut off (exit 0); on d6550e07c's page and with the wrap planted away, its
# notes say whether anything was (exit 1 if so). Then the modelled Grand Hall from outside its door wall with
# Measure up, on the candidate: every floor click deep in the hall lands within 2 cm of the floor under the
# clicked pixel (exit 0).
set -u
. .audit-lab/lib.sh
BEFORE=d6550e07c7e4047d5efe3543c47038ccf961e981
BAR=e2e/zz-lab-2d-bar-widths.spec.ts
HALL=e2e/zz-lab-grand-hall-tape.spec.ts
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_probe zz-lab-2d-bar-widths.spec.ts packages/web/$BAR
lab_step bar-widths-candidate - . env PROBE_LABEL=candidate bash .audit-lab/browser-run.sh bar-candidate $BAR
while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/bar-candidate/outcomes.txt" | cut -c1-330)
lab_old "$BEFORE" packages/web/src/pages/BlueprintPage.tsx
lab_probe zz-lab-2d-bar-widths.spec.ts packages/web/$BAR
lab_step bar-widths-before - . env PROBE_LABEL=before bash .audit-lab/browser-run.sh bar-before $BAR
while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/bar-before/outcomes.txt" | cut -c1-330)
lab_probe zz-lab-2d-bar-widths.spec.ts packages/web/$BAR
lab_step bar-widths-wrap-fault status-bar-never-wraps . env PROBE_LABEL=no-wrap bash .audit-lab/browser-run.sh bar-no-wrap $BAR
while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/bar-no-wrap/outcomes.txt" | cut -c1-330)
lab_probe zz-lab-grand-hall-tape.spec.ts packages/web/$HALL
lab_step hall-tape-probe-candidate - . env PROBE_LABEL=candidate bash .audit-lab/browser-run.sh probe-candidate $HALL
while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/probe-candidate/outcomes.txt" | cut -c1-330)
[ -f "$LAB_OUT/notes/grand-hall-tape-candidate.jsonl" ] && lab_note "$(grep '"summary"' "$LAB_OUT/notes/grand-hall-tape-candidate.jsonl" | tail -n 1 | cut -c1-330)"
