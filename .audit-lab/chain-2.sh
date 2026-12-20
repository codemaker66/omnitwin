#!/usr/bin/env bash
# The whole API suite as CI's API job runs it, unsharded, on a PostgreSQL server of its own, and the gate on its
# report (every required PostgreSQL suite ran every test): the supplier pass, onboarding and Truth Mode suites among
# them. Clean: exits 0.
set -u
. .audit-lab/lib.sh
lab_note "the whole API suite and its gate: exits 0"
lab_step api-whole-suite-and-gate - . bash .audit-lab/api-whole.sh
