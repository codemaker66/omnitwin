#!/usr/bin/env bash
# The same browser cases on the default branch's own case and fixture, for what they read before the change: the
# order that failed the case, then ten times on its own, no retries. Every step is expected to exit 0 (the case's
# first paint is its own measure; the figures are what is compared with the candidate's).
set -u
. .audit-lab/lib.sh
BASE=3fad951fbd52be2b59fac32516a9876e9b42a28d
RESOLVE=packages/web/e2e/plan-room-resolve.spec.ts
FIXTURE=packages/web/e2e/support/staged-reception.ts
CASE="linework first, accessible progress"
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
figures() { while IFS= read -r line; do lab_note "$1: $line"; done < <(node .audit-lab/paint-figures.mjs "$LAB_OUT/logs/$LAB_CHAIN-$2.log" | cut -c1-400); }

lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_note "the default branch's case and fixture in the order that failed the case, no retries"
lab_old "$BASE" "$RESOLVE" "$FIXTURE"
lab_step base-in-the-failing-order - . bash .audit-lab/browser-run.sh base-failing-order e2e/editor-mobile-shell.spec.ts e2e/editor.spec.ts e2e/editor-interactions.spec.ts e2e/plan-room-runtime-default.spec.ts e2e/plan-room-resolve.spec.ts --retries=0
told base-failing-order
figures base-failing-order base-in-the-failing-order
lab_note "the default branch's case ten times on its own, no retries"
lab_old "$BASE" "$RESOLVE" "$FIXTURE"
lab_step base-case-ten-times - . bash .audit-lab/browser-run.sh base-ten e2e/plan-room-resolve.spec.ts --grep "$CASE" --repeat-each=10 --retries=0
told base-ten
figures base-ten base-case-ten-times
