#!/usr/bin/env bash
# Two people working in one layout for real minutes, on the live stack: two browsers, each person placing, dragging
# with the mouse, dressing and taking away tables at a steady hand for three minutes from a fixed seed, over an
# ordinary link and then over a slow one. Judged only on the end: once both have rested, do both screens and the
# database hold the same layout. The rest (version questions, refused saves, the busiest minute's requests, how
# long the other's change took to show) is one summary line per run. Uses only what every version has.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh

stack_up_or_stop

lab_note "two people, three minutes each run, seed ${LAB_SEED:-20261215}: an ordinary link, then a slow one (${LAB_SLOW_MS:-500} ms a request)"
lab_probe zz-lab-live-stack.ts packages/web/e2e/zz-lab-live-stack.ts
lab_probe zz-lab-two-people.spec.ts packages/web/e2e/zz-lab-two-people.spec.ts
lab_step two-people-sessions - . bash .audit-lab/run-browsers.sh two-people-sessions e2e/zz-lab-two-people.spec.ts
notes_to_table two-people.txt "the sessions wrote nothing to notes/two-people.txt: read logs/$LAB_CHAIN-two-people-sessions.log"
