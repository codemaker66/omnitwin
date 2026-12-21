#!/usr/bin/env bash
# Shared by the chains: one timed run of the opening show's plan, on the sources of the candidate or of an earlier head
# or of the default branch. Sourced after lib.sh, from the repository root.
PUSHED=74b184668399a2d98dec1053624b357ab20b9b3a
MASTER=35aaf10c1d4becc1a99c110358b6d5a36b733d07
S=packages/web/src
A=$S/floor/assembly

# times_run <candidate | pushed | master> <number of this run of it>
#   candidate: the sources as pushed to this lane; pushed: the plan's file as the head before this change had it;
#   master: the show's files as the default branch has them (its pieces never let out of the window's limit).
times_run() {
  local variant="$1" label="$1-$2"
  case "$variant" in
    candidate) ;;
    pushed) lab_old "$PUSHED" $A/accio.ts ;;
    master) lab_old "$MASTER" $A/accio.ts $A/engine.ts $A/choreography.ts $A/show.ts ;;
  esac
  lab_probe plan-times.spec.ts packages/web/e2e/zz-lab-plan-times.spec.ts
  lab_step "plan-times-$label" - . env PLAN_TIMES_LABEL="$label" bash .audit-lab/browser-run.sh "plan-times-$label" e2e/zz-lab-plan-times.spec.ts --retries=0
  local line
  while IFS= read -r line; do lab_note "$line"; done < <(grep -a -E "plan times," "$LAB_OUT/logs/$LAB_CHAIN-plan-times-$label.log" | cut -c1-420)
}
