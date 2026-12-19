#!/usr/bin/env bash
# The browser suite's own listing at this head, kept for the inventory admission: the listing and its sha256,
# the counts, every reviewed case listed under its own identity, and the one case not yet reviewed named.
# Clean: both steps exit 0, and the second names exactly one case not yet reviewed, the refused-storage case.
set -u
. .audit-lab/lib.sh
mkdir -p "$LAB_OUT/inventory"
lab_step inventory-listing - . bash -c 'pnpm --filter @omnitwin/web exec playwright test --list --update-snapshots=none --reporter=json > "$LAB_OUT/inventory/listing.json" && sha256sum "$LAB_OUT/inventory/listing.json"'
lab_step inventory-identity - . node .audit-lab/inventory-check.mjs "$LAB_OUT/inventory/listing.json"
