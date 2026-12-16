#!/usr/bin/env bash
# The tape: today and three looks, each in the real planner from the room's opening view at 1680 x 1000, on the
# Grand Hall's floor, over a white and a black cloth, and on the Saloon's floor (surveyed, and plain as staff see it
# by default), each tape's contrast read from the still; then today beside each look; then the web typecheck with each
# tape look planted, so no picture comes from a look that would not build.
# A clean result: browser-setup exits 0; the four tape probes exit 0, each leaving its notes (a contrast row per
# tape) and 7 stills; the side-by-side step exits 0; the three typechecks exit 0.
set -u
. .audit-lab/lib.sh
PROBE=e2e/zz-lab-tape-looks.spec.ts
STROKE=packages/web/src/components/zz-lab-tape-stroke.tsx
summary() {
  local look="$1"
  while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/tape-$look/outcomes.txt" 2>/dev/null | cut -c1-330)
  [ -f "$LAB_OUT/notes/tape-$look.jsonl" ] && node -e '
const rows = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.what === "contrast");
const f = (v) => (v === null || v === undefined ? "-" : Number(v).toFixed(2));
for (const r of rows) console.log(`${r.room} ${r.tape}: line ${f(r.line)}, core ${f(r.core)}, edge ${f(r.edge)} (ground ${Object.keys(r.ground).join("/") || "-"}, ${r.samples} samples)`);
' "$LAB_OUT/notes/tape-$look.jsonl" | while IFS= read -r line; do lab_note "tape $look: $line"; done
}
lab_step browser-setup - . bash .audit-lab/browser-setup.sh

lab_probe zz-lab-tape-looks.spec.ts packages/web/$PROBE
lab_step tape-today - . env PROBE_LOOK=today bash .audit-lab/browser-run.sh tape-today $PROBE
summary today

for look in blue ivory copper; do
  lab_probe zz-lab-tape-looks.spec.ts packages/web/$PROBE
  lab_probe zz-lab-tape-stroke.tsx $STROKE
  lab_step tape-$look-with-dark-edge tape-$look-with-dark-edge . env PROBE_LOOK=$look-with-dark-edge bash .audit-lab/browser-run.sh tape-$look-with-dark-edge $PROBE
  summary $look-with-dark-edge
done

lab_probe zz-lab-side-by-side.spec.ts packages/web/e2e/zz-lab-side-by-side.spec.ts
lab_step tape-side-by-side - . env PROBE_KIND=tape bash .audit-lab/browser-run.sh tape-side-by-side e2e/zz-lab-side-by-side.spec.ts
lab_note "side by side: $(ls "$LAB_OUT/stills/side-by-side" 2>/dev/null | grep -c '^tape-') pictures"

for look in blue ivory copper; do
  lab_probe zz-lab-tape-stroke.tsx $STROKE
  lab_step typecheck-tape-$look-with-dark-edge tape-$look-with-dark-edge . pnpm --filter @omnitwin/web typecheck
done
