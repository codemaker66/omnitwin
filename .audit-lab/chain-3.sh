#!/usr/bin/env bash
# The new browser case: three times over on the candidate (exits 0); on the pushed head's drawn-notes saver
# (must fail, on the stroke lost after the 2D plan); with the tab's copy of the drawing planted away (must
# fail, the same way); then the browser suite's own listing read against the reviewed inventory (exits 0
# when the one case added is listed under the identity it is to be admitted with; the listing and its
# sha256 are kept for that admission); and the whole spec it is in, three times over (exits 0).
set -u
. .audit-lab/lib.sh
PUSHED=59e662f6fc7612f9e91044945ffa5db29b3f5ba5
NEW_CASE="refuses the site its storage"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-setup - . bash .audit-lab/browser-setup.sh

lab_note "the candidate: the new case three times over, no retries; every try passes"
lab_step new-case-three-times - . bash .audit-lab/browser-run.sh new-case e2e/editor.spec.ts -g "$NEW_CASE" --repeat-each=3 --retries=0
told new-case

lab_note "the pushed head's drawn-notes saver (${PUSHED:0:9}): the new case must fail on the stroke lost after the 2D plan"
lab_old "$PUSHED" packages/web/src/components/MarkupPersistence.tsx
lab_step new-case-before - . bash .audit-lab/browser-run.sh new-case-before e2e/editor.spec.ts -g "$NEW_CASE" --retries=0
told new-case-before

lab_note "the tab's copy of the drawing planted away: the new case must fail the same way"
lab_step new-case-copy-fault page-copy-not-read . bash .audit-lab/browser-run.sh new-case-copy-fault e2e/editor.spec.ts -g "$NEW_CASE" --retries=0
told new-case-copy-fault

lab_note "the suite's own listing against the reviewed inventory: one case not yet reviewed, the new one"
mkdir -p "$LAB_OUT/inventory"
lab_step inventory-listing - . bash -c 'pnpm --filter @omnitwin/web exec playwright test --list --update-snapshots=none --reporter=json > "$LAB_OUT/inventory/listing.json" && sha256sum "$LAB_OUT/inventory/listing.json"'
lab_step inventory-identity - . node .audit-lab/inventory-check.mjs "$LAB_OUT/inventory/listing.json"

lab_note "the whole spec the new case is in, three times over, no retries; every try passes"
lab_step editor-spec-three-times - . bash .audit-lab/browser-run.sh editor-spec e2e/editor.spec.ts --repeat-each=3 --retries=0
told editor-spec
