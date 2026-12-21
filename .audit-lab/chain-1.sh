#!/usr/bin/env bash
# Where the arrival's curtain is when the show's reduced-motion case presses Present, and whether the case as it was loses
# its press when the curtain is still up then. No retries. Each step's note says what was seen; nothing here is a pass mark
# but the last two: the case as it was must fail under a curtain held past its ceiling, and the case as it is must pass.
set -u
. .audit-lab/lib.sh
BASE=3fad951fbd52be2b59fac32516a9876e9b42a28d
SPEC=packages/web/e2e/grand-assembly.spec.ts; ASKED="where the device asks for reduced motion a layout opens as placed"
mkdir -p .audit-lab/probes
git fetch --quiet --depth=1 origin "$BASE" && git show "FETCH_HEAD:$SPEC" > .audit-lab/as-it-was.ts
node .audit-lab/say-the-curtain.mjs .audit-lab/as-it-was.ts .audit-lab/probes/grand-assembly.was.ts
node .audit-lab/say-the-curtain.mjs "$SPEC" .audit-lab/probes/grand-assembly.is.ts
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 6 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330; grep -h -o "CURTAIN .*" "$LAB_OUT/logs/$LAB_CHAIN-$1.log" | cut -c1-240); }
run() { lab_probe "grand-assembly.$3.ts" "$SPEC"; lab_step "$1" "$2" . bash .audit-lab/browser-run.sh "$1" e2e/grand-assembly.spec.ts --grep "$ASKED" --retries=0; told "$1"; }

lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_note "the case as it was, nothing planted"
run was-plain - was
lab_note "the case as it was, the curtain held eight seconds longer"
run was-held curtain-held-longer was
lab_note "the case as it was, the curtain held past its ceiling: must exit 1"
run was-held-past-its-ceiling curtain-held-past-its-ceiling was
lab_note "the case as it is, the same curtain: must exit 0"
run is-held-past-its-ceiling curtain-held-past-its-ceiling is
