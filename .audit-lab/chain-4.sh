#!/usr/bin/env bash
# Candidate and default branch on one machine, taking turns: the case five times on the candidate, five on the default
# branch's own case and fixture, and again, so that the machine's own speed and its warmth are the same for both. Then
# each planted fault and the candidate's case on the default branch's fixture, none of which may pass. No retries.
#   exit 0: the setup and the four turns.
#   exit 1: each fault, and the candidate's case on the default branch's fixture.
set -u
. .audit-lab/lib.sh
BASE=3fad951fbd52be2b59fac32516a9876e9b42a28d
RESOLVE=packages/web/e2e/plan-room-resolve.spec.ts
FIXTURE=packages/web/e2e/support/staged-reception.ts
CASE="linework first, accessible progress"
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
figures() { while IFS= read -r line; do lab_note "$1: $line"; done < <(node .audit-lab/paint-figures.mjs "$LAB_OUT/logs/$LAB_CHAIN-$2.log" | cut -c1-400); }

lab_step browser-setup - . bash .audit-lab/browser-setup.sh
for turn in first second; do
  lab_note "turn $turn: the candidate's case five times: must exit 0"
  lab_step "candidate-$turn-turn" - . bash .audit-lab/browser-run.sh "candidate-$turn" e2e/plan-room-resolve.spec.ts --grep "$CASE" --repeat-each=5 --retries=0
  told "candidate-$turn"
  figures "candidate-$turn" "candidate-$turn-turn"
  lab_note "turn $turn: the default branch's case and fixture five times: expected to exit 0"
  lab_old "$BASE" "$RESOLVE" "$FIXTURE"
  lab_step "base-$turn-turn" - . bash .audit-lab/browser-run.sh "base-$turn" e2e/plan-room-resolve.spec.ts --grep "$CASE" --repeat-each=5 --retries=0
  told "base-$turn"
  figures "base-$turn" "base-$turn-turn"
done

lab_note "each planted fault, and the candidate's case on the default branch's fixture: each must exit 1"
lab_step fault-limit-held-from-the-navigation limit-held-from-the-navigation . bash .audit-lab/browser-run.sh fault-limit-at-navigation e2e/plan-room-resolve.spec.ts --grep "$CASE" --retries=0
told fault-limit-at-navigation
figures fault-limit-at-navigation fault-limit-held-from-the-navigation
lab_step fault-limit-never-begins limit-never-begins . bash .audit-lab/browser-run.sh fault-limit-never-begins e2e/plan-room-resolve.spec.ts --grep "$CASE" --retries=0
told fault-limit-never-begins
lab_step fault-first-module-held first-module-held-past-the-window . bash .audit-lab/browser-run.sh fault-module-held e2e/plan-room-resolve.spec.ts --grep "$CASE" --retries=0
told fault-module-held
figures fault-module-held fault-first-module-held
lab_old "$BASE" "$FIXTURE"
lab_step candidate-case-on-the-base-fixture - . bash .audit-lab/browser-run.sh candidate-on-base-fixture e2e/plan-room-resolve.spec.ts --grep "$CASE" --retries=0
told candidate-on-base-fixture
