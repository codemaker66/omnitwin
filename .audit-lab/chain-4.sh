#!/usr/bin/env bash
# The probe in the real planner: the modelled Grand Hall at its opening view, which it checks stands outside the
# door wall and above the hall, Measure, floor points deep in the hall, each point taken written to
# notes/grand-hall-tape-<label>.jsonl beside the floor point under the clicked pixel. On the candidate it exits 0
# (every point within 2 cm of that floor point). On the pushed head's sources it exits 1 if a face the cutaway has
# taken away takes a click, and 0 if none does; its notes say which, point by point.
set -u
. .audit-lab/lib.sh
BEFORE=45343e9b81910387907eb28f6d5abf426e4f1b26
S=packages/web/src
PROBE=e2e/zz-lab-grand-hall-tape.spec.ts
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_probe zz-lab-grand-hall-tape.spec.ts packages/web/$PROBE
lab_step hall-tape-probe-candidate - . env PROBE_LABEL=candidate bash .audit-lab/browser-run.sh probe-candidate $PROBE
while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/probe-candidate/outcomes.txt" | cut -c1-330)
[ -f "$LAB_OUT/notes/grand-hall-tape-candidate.jsonl" ] && lab_note "$(grep '"summary"' "$LAB_OUT/notes/grand-hall-tape-candidate.jsonl" | tail -n 1 | cut -c1-330)"
lab_note "the same probe on the pushed head's sources (${BEFORE:0:9})"
lab_old "$BEFORE" $S/components/grand-hall/GrandHallModel.tsx $S/components/grand-hall/hall-materials.ts $S/lib/measure-pick.ts $S/lib/raycast-gate.ts $S/components/PlacedFurniture.tsx $S/components/MeasurementTool.tsx
lab_probe zz-lab-grand-hall-tape.spec.ts packages/web/$PROBE
lab_step hall-tape-probe-pushed-head - . env PROBE_LABEL=pushed-head bash .audit-lab/browser-run.sh probe-pushed-head $PROBE
while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/probe-pushed-head/outcomes.txt" | cut -c1-330)
[ -f "$LAB_OUT/notes/grand-hall-tape-pushed-head.jsonl" ] && lab_note "$(grep '"summary"' "$LAB_OUT/notes/grand-hall-tape-pushed-head.jsonl" | tail -n 1 | cut -c1-330)"
