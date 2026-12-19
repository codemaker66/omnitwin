#!/usr/bin/env bash
# The browser suite's own listing at this head, kept for the admission (its sha256, and the one case gone and
# the one case not yet reviewed, both the storage-refused case); then one timed trial of that case on this
# machine. Clean: every step exits 0; the trial's times are read from its log.
set -u
. .audit-lab/lib.sh
mkdir -p "$LAB_OUT/inventory"
lab_step inventory-listing - . bash -c 'pnpm --filter @omnitwin/web exec playwright test --list --update-snapshots=none --reporter=json > "$LAB_OUT/inventory/listing.json" && sha256sum "$LAB_OUT/inventory/listing.json"'
lab_step listing-read - . node .audit-lab/listing-read.mjs "$LAB_OUT/inventory/listing.json"
lab_note "the web package's own lint and typecheck with the changed spec: both exit 0"
lab_step web-lint - . pnpm --filter @omnitwin/web lint
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_note "machine: $(cat /sys/class/dmi/id/sys_vendor 2>/dev/null) | $(grep -rhoE '[a-z0-9.-]*archive\.ubuntu\.com' /etc/apt 2>/dev/null | sort -u | tr '\n' ' ')"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step trial - . bash .audit-lab/trial.sh
