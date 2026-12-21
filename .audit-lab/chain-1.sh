#!/usr/bin/env bash
# When the editor's right-click case presses the room, against the arrival's curtain: the candidate's code and the code
# before it, taking turns on one machine. Three ways of pressing, six times each a turn, in one warm browser: as the case
# does (the pill counts as visible, a quarter of a second, the canvas's box), as soon as the pill counts as visible, and
# after the curtain has gone. Nothing is asserted about the dialog: each press says what it met and whether it opened.
# Every step exits 0.
set -u
. .audit-lab/lib.sh
BEFORE=7b07ca0354fac67b3a1b54f87016b9eac00b9d67
S=packages/web/src
CHANGED="$S/components/SelectionSystem.tsx $S/components/editor/PlannerScene.tsx $S/floor/assembly/GrandAssembly.tsx $S/floor/assembly/accio.ts $S/floor/assembly/choreography.ts $S/floor/assembly/engine.ts $S/floor/assembly/recall.ts $S/floor/assembly/show.ts"
mkdir -p .audit-lab/probes
cat packages/web/e2e/editor.spec.ts .audit-lab/probe-tail.ts > .audit-lab/probes/pov-race-probe.spec.ts
figures() { while IFS= read -r line; do lab_note "$1: $line"; done < <(node .audit-lab/race-figures.mjs "$LAB_OUT/logs/$LAB_CHAIN-$1.log" | cut -c1-420); }
turn() {
  lab_step "$1" - . bash .audit-lab/browser-run.sh "$1" e2e/pov-race-probe.spec.ts --grep "probe press" --repeat-each=6 --retries=0
  figures "$1"
}

lab_step browser-setup - . bash .audit-lab/browser-setup.sh
for n in first second; do
  lab_note "turn $n: the candidate"
  lab_probe pov-race-probe.spec.ts packages/web/e2e/pov-race-probe.spec.ts
  turn "candidate-$n"
  lab_note "turn $n: the same with the candidate's source files as they were before it"
  # shellcheck disable=SC2086
  lab_old "$BEFORE" $CHANGED
  lab_probe pov-race-probe.spec.ts packages/web/e2e/pov-race-probe.spec.ts
  turn "before-$n"
done
