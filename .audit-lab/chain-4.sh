#!/usr/bin/env bash
# What a measuring click and a double click's pick cost, in Chromium with the CPU slowed four times, in the Grand
# Hall with 60 white-clothed rounds and 600 chairs: the same click twenty times low down the middle (the first, cold,
# alone), five from each of four other views (one a steep plan view), twenty double-click picks; in
# notes/tape-cost-<label>.json and in the table. On the candidate and on d6550e07c's sources. Both steps exit 0;
# the numbers are the result.
set -u
. .audit-lab/lib.sh
BEFORE=d6550e07c7e4047d5efe3543c47038ccf961e981
S=packages/web/src
COST=e2e/zz-lab-tape-cost.spec.ts
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_probe zz-lab-tape-cost.spec.ts packages/web/$COST
lab_step cost-candidate - . env PROBE_LABEL=candidate PROBE_PICK=selection bash .audit-lab/browser-run.sh cost-candidate $COST
[ -f "$LAB_OUT/notes/tape-cost-candidate.json" ] && lab_note "$(node -e 'const r=require(process.argv[1]);const f=(v)=>v.toFixed(1);console.log(`candidate: measure click first (cold) ${f(r.firstClick)} ms; next 19 median ${f(r.measureClick.median)} ms, worst ${f(r.measureClick.worst)} ms; other views ${r.otherViews.map((v)=>v.view+" worst "+f(v.worst)).join("; ")} ms; worst of all ${f(r.worstClickOfAll)} ms; double click pick median ${f(r.doubleClickPick.median)} ms, worst ${f(r.doubleClickPick.worst)} ms`)' "$LAB_OUT/notes/tape-cost-candidate.json")"
lab_old "$BEFORE" $S/components/PlacedFurniture.tsx $S/lib/measure-pick.ts $S/lib/raycast-gate.ts $S/components/meshes/crafted/crafted-slugs.ts $S/components/MeasurementTool.tsx $S/components/SelectionSystem.tsx
lab_probe zz-lab-tape-cost.spec.ts packages/web/$COST
lab_step cost-before - . env PROBE_LABEL=before PROBE_PICK=three bash .audit-lab/browser-run.sh cost-before $COST
[ -f "$LAB_OUT/notes/tape-cost-before.json" ] && lab_note "$(node -e 'const r=require(process.argv[1]);const f=(v)=>v.toFixed(1);console.log(`before: measure click first (cold) ${f(r.firstClick)} ms; next 19 median ${f(r.measureClick.median)} ms, worst ${f(r.measureClick.worst)} ms; other views ${r.otherViews.map((v)=>v.view+" worst "+f(v.worst)).join("; ")} ms; worst of all ${f(r.worstClickOfAll)} ms; double click pick median ${f(r.doubleClickPick.median)} ms, worst ${f(r.doubleClickPick.worst)} ms`)' "$LAB_OUT/notes/tape-cost-before.json")"
