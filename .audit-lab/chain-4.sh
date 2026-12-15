#!/usr/bin/env bash
# The job's own command on two kinds of bad night, with its own five seconds a wait. It must exit 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
probe_step held-night - zz-lab-held-night.test.ts
