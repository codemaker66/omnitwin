#!/usr/bin/env bash
# Each rule of the reuse taken out one at a time, each failing the case named for it: the room read without its
# lock first, then every earlier rule again at this head, and the validator's context digest made blind to the
# context.
set -u
. .audit-lab/lib.sh
. .audit-lab/titles.sh
lab_note "each fault must fail the case named for it"
lab_step fault-unlocked-room-change room-read-without-its-lock . bash .audit-lab/phase-suite.sh fault_unlocked_change -t "$WAIT_CHANGE"
lab_step fault-unlocked-room-deletion room-read-without-its-lock . bash .audit-lab/phase-suite.sh fault_unlocked_delete -t "$WAIT_DELETE"
lab_step fault-unlocked-change-waits room-read-without-its-lock . bash .audit-lab/phase-suite.sh fault_unlocked_waits -t "$CHANGE_WAITS"
lab_step fault-room reuse-ignores-the-room . bash .audit-lab/phase-suite.sh fault_room -t "$OUTLINE"
lab_step fault-outline-only-runtime reuse-compares-only-the-outline . bash .audit-lab/phase-suite.sh fault_outline_runtime -t "$RUNTIME"
lab_step fault-outline-only-name-height reuse-compares-only-the-outline . bash .audit-lab/phase-suite.sh fault_outline_name -t "$NAME_HEIGHT"
lab_step fault-policy reuse-ignores-the-planning-policy . bash .audit-lab/phase-suite.sh fault_policy -t "$POLICY"
lab_step fault-tolerances reuse-ignores-the-tolerances . bash .audit-lab/phase-suite.sh fault_tolerances -t "$TOLERANCES"
lab_step fault-validator reuse-ignores-the-validator . bash .audit-lab/phase-suite.sh fault_validator -t "$VALIDATOR"
lab_step fault-context reuse-ignores-the-validator-context . bash .audit-lab/phase-suite.sh fault_context -t "$CONTEXT"
lab_step fault-instructions reuse-ignores-the-instructions . bash .audit-lab/phase-suite.sh fault_instructions -t "$INSTRUCTIONS"
lab_step fault-maker reuse-ignores-the-maker . bash .audit-lab/phase-suite.sh fault_maker -t "$MAKER"
lab_step fault-raw-room-spaces room-read-without-its-schema . bash .audit-lab/phase-suite.sh fault_raw_spaces -t "$SPACES"
lab_step fault-raw-room-size room-read-without-its-schema . bash .audit-lab/phase-suite.sh fault_raw_nan -t "$NAN"
lab_step fault-room-read-late room-read-only-when-rebuilding . bash .audit-lab/phase-suite.sh fault_read_late -t "$GONE"
lab_step fault-context-digest context-digest-ignores-the-context packages/types npx vitest run --reporter=verbose src/__tests__/layout-validator.test.ts -t "names the context digest a run records"
