#!/usr/bin/env bash
# Shared by chains 3 and 4: put the lab stage and the spec in place for the next step, and copy a browser step's
# outcome into the table.
SPEC=e2e/zz-lab-ribbon-foot.spec.ts
MASTER=a9e57be6ab295bfd9f9839c73ae9ea6850c752dc
SHEETS="packages/web/src/components/editor/cockpit/when-ribbon.css packages/web/src/components/editor/cockpit/ReferenceViewer.css"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
stage() {
  lab_probe zz-lab-ribbon-stage.html packages/web/zz-lab-ribbon-stage.html
  lab_probe zz-lab-ribbon-stage.tsx packages/web/src/zz-lab-ribbon-stage.tsx
  lab_probe zz-lab-ribbon-foot.spec.ts packages/web/$SPEC
}
outcomes() {
  while IFS= read -r line; do lab_note "$line"; done < <(head -n 24 "$LAB_OUT/browser/$1/outcomes.txt" 2>/dev/null | cut -c1-330)
}
