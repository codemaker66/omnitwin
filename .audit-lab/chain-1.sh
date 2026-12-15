#!/usr/bin/env bash
# The planner's side of the tie between a piece's note and the nightly pass: the contract file, the record of
# where each gesture writes the note, the faults the note-places case must catch, and the sender's file.
set -u
. .audit-lab/lib.sh
CONTRACT=src/__tests__/action-log-contract.test.tsx
lab_step contract - packages/web npx vitest run "$CONTRACT"
lab_step note-places-by-gesture - packages/web bash -c 'node ../../.audit-lab/make-gesture-record-probe.mjs && npx vitest run src/__tests__/zz-lab-note-places-by-gesture.test.tsx -t "writes a piece"'
for fault in restore-writes-the-note-under-another-member restore-written-as-a-new-kind a-note-on-one-piece-only \
  note-start-copied-into-the-label replace-hands-its-note-to-another-member duplicate-carries-the-note fold-keeps-its-first-payload; do
  lab_step "contract-with-$fault" "$fault" packages/web npx vitest run "$CONTRACT" -t "writes a piece"
done
lab_step sync-server - packages/web npx vitest run src/stores/__tests__/action-log-sync-server.test.ts
