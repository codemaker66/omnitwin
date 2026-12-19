#!/usr/bin/env bash
# The cost of the tape's pick, timed in Node on this hosted machine: the arithmetic a measuring click runs to find
# what was clicked (the raycaster set from the camera, intersectObjects over the scene, measuredPoint), on the
# planner's own furniture component holding 60 white-clothed rounds and 600 banquet chairs over its hidden
# interaction floor at the Grand Hall's size, packed closer than they could stand so an aisle of floor stays open.
# 800 picks from five views, on pieces, on the floor and on nothing, the first (cold) alone; median and worst; then
# the same picks with the rounds' hidden copies kept from the raycaster, to show what the copies cost.
# Not a browser frame, not a slowed CPU, not the owner's device; the hall's model is not in the scene. On the
# candidate and on d6550e07c's sources. Each step exits 0 when every figure was taken, 1 if any is missing.
set -u
. .audit-lab/lib.sh
BEFORE=d6550e07c7e4047d5efe3543c47038ccf961e981
S=packages/web/src
PROBE=src/lib/__tests__/zz-lab-pick-cost.test.tsx
told() { [ -f "$LAB_OUT/notes/pick-cost-$1.txt" ] && while IFS= read -r line; do lab_note "$line"; done < "$LAB_OUT/notes/pick-cost-$1.txt"; }
lab_note "machine: vendor '$(cat /sys/class/dmi/id/sys_vendor 2>/dev/null)' product '$(cat /sys/class/dmi/id/product_name 2>/dev/null)' cpu '$(grep -m1 'model name' /proc/cpuinfo 2>/dev/null | sed 's/.*: //')' cpus $(nproc)"
lab_probe zz-lab-pick-cost.test.tsx packages/web/$PROBE
lab_step pick-cost-candidate - packages/web env LAB_OUT="$LAB_OUT" PROBE_LABEL=candidate npx vitest run $PROBE
told candidate
lab_old "$BEFORE" $S/components/PlacedFurniture.tsx $S/lib/measure-pick.ts $S/lib/raycast-gate.ts $S/components/meshes/crafted/crafted-slugs.ts $S/components/MeasurementTool.tsx $S/components/SelectionSystem.tsx
lab_probe zz-lab-pick-cost.test.tsx packages/web/$PROBE
lab_step pick-cost-before - packages/web env LAB_OUT="$LAB_OUT" PROBE_LABEL=before npx vitest run $PROBE
told before
