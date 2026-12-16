#!/usr/bin/env bash
# Measure's line: today and two looks, each in the real planner in the modelled Grand Hall at 1280, 1440, 1680 and
# 1920 px wide and on a phone-wide window, then today beside each look; then the web typecheck with each line look
# planted, so no picture comes from a look that would not build.
# A clean result: browser-setup exits 0; the three line probes exit 0, each leaving its notes and 20 stills;
# the side-by-side step exits 0; the two typechecks exit 0.
set -u
. .audit-lab/lib.sh
PROBE=e2e/zz-lab-measure-line.spec.ts
summary() {
  local look="$1"
  while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/line-$look/outcomes.txt" 2>/dev/null | cut -c1-330)
  [ -f "$LAB_OUT/notes/measure-line-$look.jsonl" ] && lab_note "line $look: $(grep -c '"what":"speaker"' "$LAB_OUT/notes/measure-line-$look.jsonl") speaker boxes measured, $(ls "$LAB_OUT/stills" 2>/dev/null | grep -c "^line-$look-") stills"
}
lab_step browser-setup - . bash .audit-lab/browser-setup.sh

lab_probe zz-lab-measure-line.spec.ts packages/web/$PROBE
lab_step line-today - . env PROBE_LOOK=today bash .audit-lab/browser-run.sh line-today $PROBE
summary today

lab_probe zz-lab-measure-line.spec.ts packages/web/$PROBE
lab_step line-under-the-tool-bar measure-line-under-the-tool-bar . env PROBE_LOOK=under-the-tool-bar bash .audit-lab/browser-run.sh line-under-the-tool-bar $PROBE
summary under-the-tool-bar

lab_probe zz-lab-measure-line.spec.ts packages/web/$PROBE
lab_step line-where-notices-show measure-line-where-notices-show . env PROBE_LOOK=where-notices-show bash .audit-lab/browser-run.sh line-where-notices-show $PROBE
summary where-notices-show

lab_probe zz-lab-side-by-side.spec.ts packages/web/e2e/zz-lab-side-by-side.spec.ts
lab_step line-side-by-side - . env PROBE_KIND=line bash .audit-lab/browser-run.sh line-side-by-side e2e/zz-lab-side-by-side.spec.ts
lab_note "side by side: $(ls "$LAB_OUT/stills/side-by-side" 2>/dev/null | grep -c '^line-') pictures"

lab_step typecheck-line-under-the-tool-bar measure-line-under-the-tool-bar . pnpm --filter @omnitwin/web typecheck
lab_step typecheck-line-where-notices-show measure-line-where-notices-show . pnpm --filter @omnitwin/web typecheck
