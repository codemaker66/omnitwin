#!/usr/bin/env bash
# The four cases that press the planner by hand: each waits for the arrival's curtain now. No retries, so a try that
# fails counts.
#   exit 0: the setup; the three files whole; the four cases five times each; the four with the curtain held longer; and
#           the drag case as it was, which is blind there.
#   exit 1: the three other cases as they were with the curtain held longer; and the drag case as it is, where a drag is
#           taken for a click.
set -u
. .audit-lab/lib.sh
BASE=3fad951fbd52be2b59fac32516a9876e9b42a28d
EDITOR=e2e/editor.spec.ts; TOUCH=e2e/planner-touch-arbiter.spec.ts; SHOW=e2e/grand-assembly.spec.ts
CLICK="creates a camera POV reference"; DRAG="right-drag orbit does not open"; SWIPE="a swipe looks, a tap and a hold place"; ASKED="where the device asks for reduced motion a layout opens as placed"
HELD=curtain-held-longer; DRAGGED=curtain-held-and-drag-taken-for-a-click
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
run() { local label="$1" fault="$2" spec="$3" title="$4"; shift 4; lab_step "$label" "$fault" . bash .audit-lab/browser-run.sh "$label" "$spec" --grep "$title" --retries=0 "$@"; told "$label"; }
before() { lab_old "$BASE" packages/web/e2e/editor.spec.ts packages/web/e2e/planner-touch-arbiter.spec.ts packages/web/e2e/grand-assembly.spec.ts; }

lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_note "the three files whole: must exit 0"
lab_step files-whole - . bash .audit-lab/browser-run.sh files-whole "$EDITOR" "$TOUCH" "$SHOW" --retries=0
told files-whole
lab_note "the four cases five times each: must exit 0"
run click-five-times - "$EDITOR" "$CLICK" --repeat-each=5
run drag-five-times - "$EDITOR" "$DRAG" --repeat-each=5
run swipe-five-times - "$TOUCH" "$SWIPE" --repeat-each=5
run asked-show-three-times - "$SHOW" "$ASKED" --repeat-each=3
lab_note "the curtain held eight seconds longer, the cases as they are: must exit 0"
run click-held-curtain "$HELD" "$EDITOR" "$CLICK"
run drag-held-curtain "$HELD" "$EDITOR" "$DRAG"
run swipe-held-curtain "$HELD" "$TOUCH" "$SWIPE"
run asked-show-held-curtain "$HELD" "$SHOW" "$ASKED"
lab_note "the same curtain, the cases as they were: must exit 1"
before; run click-before-held-curtain "$HELD" "$EDITOR" "$CLICK"
before; run swipe-before-held-curtain "$HELD" "$TOUCH" "$SWIPE"
before; run asked-show-before-held-curtain "$HELD" "$SHOW" "$ASKED"
lab_note "a drag taken for a click under the held curtain: the case as it was does not see it and exits 0; the case as it is must exit 1"
before; run drag-before-blind "$DRAGGED" "$EDITOR" "$DRAG"
run drag-sees-it "$DRAGGED" "$EDITOR" "$DRAG"
