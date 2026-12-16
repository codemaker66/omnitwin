#!/usr/bin/env bash
# The claim guard's cases on the candidate, once and then three times over (every step exits 0); then each of
# the ten planted faults against the case named for it (every fault step must fail, on that case).
set -u
. .audit-lab/lib.sh
GUARD=src/__tests__/public-claim-guard.test.ts

lab_note "the candidate: every step exits 0"
lab_step guard-cases - packages/web npx vitest run $GUARD
lab_step guard-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $GUARD || exit 1; done"
lab_step tape-cases-beside - packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx src/lib/__tests__/measurement.test.ts src/components/editor/cockpit/__tests__/v1-copy-guard.test.tsx

lab_note "one fault planted for each rule: every step must fail, on the case named"
lab_step threshold-fault tape-threshold-back-in-the-library packages/web npx vitest run src/lib/__tests__/measurement.test.ts -t "never a threshold"
lab_step exit-words-fault tape-speaks-an-exit-verdict packages/web npx vitest run $GUARD -t "finds no verdict"
lab_step exit-words-spoken-fault tape-speaks-an-exit-verdict packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx -t "shows and speaks its length"
lab_step label-colour-fault tape-label-red-when-short packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx -t "looks the same whatever its length"
lab_step line-colour-fault tape-line-green-or-red-by-length packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx -t "looks the same whatever its length"
lab_step tool-out-of-guard-fault tape-tool-out-of-the-guard packages/web npx vitest run $GUARD -t "reads the tape and its library"
lab_step library-out-of-guard-fault tape-library-out-of-the-guard packages/web npx vitest run $GUARD -t "reads the tape and its library"
lab_step gangway-words-fault tape-says-a-gangway-is-too-narrow packages/web npx vitest run $GUARD -t "finds no verdict"
lab_step solver-unlisted-fault solver-wording-off-the-owners-list packages/web npx vitest run $GUARD -t "finds no verdict"
lab_step solver-changed-fault solver-wording-changed-under-the-list packages/web npx vitest run $GUARD -t "leaves to the owner only verdicts that are still there"
lab_step second-solver-message-fault second-solver-message-below-minimum-clearance packages/web npx vitest run $GUARD -t "finds no verdict"
lab_step second-solver-message-count-fault second-solver-message-below-minimum-clearance packages/web npx vitest run $GUARD -t "leaves to the owner only verdicts that are still there"
