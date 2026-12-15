#!/usr/bin/env bash
# The grouped writes as committed: what they leave stored, byte for byte, and what one costs as the tables grow.
# What each step should end with is in the line above it. The write-cost step comes last: it fills the database.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
# exit 0: on hostile rows every stored column is as the statement a row left it
probe_step same-bytes - zz-lab-same-bytes.test.ts
# exit 1 in its first case if a write's cost grows with the other layouts' saved revisions, 0 if it does not
probe_step write-cost - zz-lab-write-cost.test.ts
