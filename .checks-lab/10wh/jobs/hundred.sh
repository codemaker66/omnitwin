#!/usr/bin/env bash
# The room plans page of today, opened again and again: does it ever wait without end, and what does it say when the answer about the venue is a bad one?
source "$(dirname "$0")/../lab.sh"
nproc
timed chromium_in & CHROMIUM=$!
timed site_build before & BUILD=$!
timed db_up || exit 1
timed small || exit 1
timed fill tenx_busy 0.1 || exit 1
# The made-up venue takes the address name that the drawings belong to, so that the page shows them.
psql -q -X -d tenx_busy -v ON_ERROR_STOP=1 -c "UPDATE venues SET slug = 'trades-hall-glasgow' WHERE id = '7a000000-0000-4000-8000-000000000001'" || exit 1
wait $CHROMIUM || exit 1
wait $BUILD || exit 1
stack tenx_busy 3631 --delay=11 --connect=37 --prod-pool || exit 1
site before 5730 3631 0 || exit 1
timed node "$LAB/hundred.mjs" --port=5730 --until=$((345 - SECONDS))
