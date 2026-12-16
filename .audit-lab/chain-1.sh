#!/usr/bin/env bash
# The freeze on PostgreSQL through the real routes: the phase layout suite whole on the change, its new race case
# twice more, the whole suite on the evidence service as the default branch has it (exactly the twelve new cases
# that change what is frozen must fail there; the two reuse cases and every older case must pass), then each of
# those twelve alone on that service.
set -u
. .audit-lab/lib.sh
. .audit-lab/titles.sh
MASTER=ff4d8b1d526130a67fd7456c891ce19c26a653f5
SERVICE=packages/api/src/services/saved-layout-evidence.ts
lab_note "the change: every step exits 0"
lab_step phase-suite-on-the-change - . bash .audit-lab/phase-suite.sh whole_change
lab_step two-people-again - . bash .audit-lab/phase-suite.sh race_again -t "$RACE"
lab_step two-people-once-more - . bash .audit-lab/phase-suite.sh race_more -t "$RACE"
lab_note "the evidence service as the default branch has it: the step must fail, on the twelve cases named below and no other"
lab_old "$MASTER" "$SERVICE"
lab_step phase-suite-on-the-default-branch - . bash .audit-lab/phase-suite.sh whole_master
lab_note "each new case alone on the default branch's service: each step must fail"
lab_old "$MASTER" "$SERVICE"; lab_step old-outline - . bash .audit-lab/phase-suite.sh old_outline -t "$OUTLINE"
lab_old "$MASTER" "$SERVICE"; lab_step old-runtime-package - . bash .audit-lab/phase-suite.sh old_runtime -t "$RUNTIME"
lab_old "$MASTER" "$SERVICE"; lab_step old-planning-policy - . bash .audit-lab/phase-suite.sh old_policy -t "$POLICY"
lab_old "$MASTER" "$SERVICE"; lab_step old-tolerances - . bash .audit-lab/phase-suite.sh old_tolerances -t "$TOLERANCES"
lab_old "$MASTER" "$SERVICE"; lab_step old-validator - . bash .audit-lab/phase-suite.sh old_validator -t "$VALIDATOR"
lab_old "$MASTER" "$SERVICE"; lab_step old-validator-context - . bash .audit-lab/phase-suite.sh old_context -t "$CONTEXT"
lab_old "$MASTER" "$SERVICE"; lab_step old-two-people - . bash .audit-lab/phase-suite.sh old_race -t "$RACE"
lab_old "$MASTER" "$SERVICE"; lab_step old-name-or-height - . bash .audit-lab/phase-suite.sh old_name_height -t "$NAME_HEIGHT"
lab_old "$MASTER" "$SERVICE"; lab_step old-size-not-a-number - . bash .audit-lab/phase-suite.sh old_nan -t "$NAN"
lab_old "$MASTER" "$SERVICE"; lab_step old-instructions - . bash .audit-lab/phase-suite.sh old_instructions -t "$INSTRUCTIONS"
lab_old "$MASTER" "$SERVICE"; lab_step old-maker - . bash .audit-lab/phase-suite.sh old_maker -t "$MAKER"
lab_old "$MASTER" "$SERVICE"; lab_step old-room-gone - . bash .audit-lab/phase-suite.sh old_gone -t "$GONE"
