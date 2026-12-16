#!/usr/bin/env bash
# The freeze on PostgreSQL through the real routes: the phase layout suite whole on the change, every case that
# races two connections three times more, the whole suite on the evidence service as the default branch has it,
# and the three lock cases alone there (each must fail: that service never reads the room when it reuses).
set -u
. .audit-lab/lib.sh
. .audit-lab/titles.sh
MASTER=ff4d8b1d526130a67fd7456c891ce19c26a653f5
SERVICE=packages/api/src/services/saved-layout-evidence.ts
lab_note "the change: every step exits 0"
lab_step phase-suite-on-the-change - . bash .audit-lab/phase-suite.sh whole_change
lab_step racing-cases-again - . bash .audit-lab/phase-suite.sh racing_two -t "$RACING"
lab_step racing-cases-third-time - . bash .audit-lab/phase-suite.sh racing_three -t "$RACING"
lab_step racing-cases-fourth-time - . bash .audit-lab/phase-suite.sh racing_four -t "$RACING"
lab_note "the default branch's service: the step must fail, on the fifteen cases the hand-back names and no other"
lab_old "$MASTER" "$SERVICE"
lab_step phase-suite-on-the-default-branch - . bash .audit-lab/phase-suite.sh whole_master
lab_note "each lock case alone on the default branch's service: each step must fail"
lab_old "$MASTER" "$SERVICE"; lab_step old-wait-for-change - . bash .audit-lab/phase-suite.sh old_wait_change -t "$WAIT_CHANGE"
lab_old "$MASTER" "$SERVICE"; lab_step old-wait-for-deletion - . bash .audit-lab/phase-suite.sh old_wait_delete -t "$WAIT_DELETE"
lab_old "$MASTER" "$SERVICE"; lab_step old-change-waits - . bash .audit-lab/phase-suite.sh old_change_waits -t "$CHANGE_WAITS"
