#!/usr/bin/env bash
# The admitted head: the reviewed inventory's own tests and the tooling tests (exit 0); then the browser suite's own
# listing read against the reviewed inventory after the admission: every reviewed case listed under its own identity
# and none unreviewed (exits 0), and the listing's sha256 the one the last admission names (exits 0).
set -u
. .audit-lab/lib.sh
lab_note "the admitted head: the inventory's own tests and the tooling tests exit 0"
lab_step browser-inventory-tests - . node --test .github/gpu/*.test.mjs
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_note "the suite's own listing against the reviewed inventory, after the admission: none unreviewed"
mkdir -p "$LAB_OUT/inventory"
lab_step inventory-listing - . bash -c 'pnpm --filter @omnitwin/web exec playwright test --list --update-snapshots=none --reporter=json > "$LAB_OUT/inventory/listing.json" && sha256sum "$LAB_OUT/inventory/listing.json"'
lab_step inventory-identity - . node .audit-lab/inventory-admitted.mjs "$LAB_OUT/inventory/listing.json"
lab_step inventory-sha-as-admitted - . node .audit-lab/inventory-admitted.mjs "$LAB_OUT/inventory/listing.json" --sha
