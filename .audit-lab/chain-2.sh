#!/usr/bin/env bash
# On the tree as it goes out: the night's words beside those of the code before, what a failed allergy statement
# leaves behind, and every stored column on hostile rows. Every step must exit 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
probe_step night - zz-lab-night.test.ts
probe_step after-a-failure - zz-lab-after-a-failure.test.ts
probe_step same-bytes - zz-lab-same-bytes.test.ts
