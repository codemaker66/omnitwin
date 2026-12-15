#!/usr/bin/env bash
# The second try, one layout at a time, on this tree (must exit 0); and what each code does when a database refuses
# every BEGIN (exit 0 whatever happens: it is read in the notes).
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
probe_step second-try - zz-lab-second-try.test.ts
probe_step begin-refused - zz-lab-begin-refused.test.ts
