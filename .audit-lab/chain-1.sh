#!/usr/bin/env bash
# A whole night as the job runs it, 80 ms there and back from the database, with one layout of 1,500 saved
# revisions of a full room and 3,000 logged changes due between two small ones: finished, ended halfway and then
# finished by the next night, and the cost of each read. It must exit 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
probe_step whole-night - zz-lab-whole-night.test.ts
