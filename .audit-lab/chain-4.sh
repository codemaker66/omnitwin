#!/usr/bin/env bash
# What a person's measuring click and double click cost, in Chromium with the CPU slowed four times, in the Grand
# Hall with 60 white-clothed rounds and 600 chairs. The probe first waits for the state a person can click in: the
# arrival's curtain gone and the Grand Hall's welcome (a modal dialog over the room) passed by Open planner. Then
# real mouse clicks on one point of the canvas that the click reaches (clear twice, a second apart), each timed
# from a capture mark to a bubble mark around every click handler, and by the browser's Event Timing where it
# reports (16 ms or more). The same measuring click twenty times low down the middle (the first, cold, alone), five
# from each of four other views (one a steep plan view), twenty double clicks. On the candidate and on d6550e07c's
# sources. Each step exits 0 when every timing was taken, and 1 if any is missing; the figures are the result, in
# notes/tape-cost-<label>.json and .txt and below.
set -u
. .audit-lab/lib.sh
BEFORE=d6550e07c7e4047d5efe3543c47038ccf961e981
S=packages/web/src
COST=e2e/zz-lab-tape-cost.spec.ts
told() { [ -f "$LAB_OUT/notes/tape-cost-$1.txt" ] && while IFS= read -r line; do lab_note "$line"; done < "$LAB_OUT/notes/tape-cost-$1.txt"; }
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_probe zz-lab-tape-cost.spec.ts packages/web/$COST
lab_step cost-candidate - . env PROBE_LABEL=candidate bash .audit-lab/browser-run.sh cost-candidate $COST
told candidate
lab_old "$BEFORE" $S/components/PlacedFurniture.tsx $S/lib/measure-pick.ts $S/lib/raycast-gate.ts $S/components/meshes/crafted/crafted-slugs.ts $S/components/MeasurementTool.tsx $S/components/SelectionSystem.tsx
lab_probe zz-lab-tape-cost.spec.ts packages/web/$COST
lab_step cost-before - . env PROBE_LABEL=before bash .audit-lab/browser-run.sh cost-before $COST
told before
