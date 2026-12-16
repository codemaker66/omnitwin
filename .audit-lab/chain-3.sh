#!/usr/bin/env bash
# The pages in Chromium, at 1366 x 641 and on a phone (390 x 844): the live stack (.audit-lab/stack.sh), the
# made-up data the pages need, then every page measured on the default branch's web sources and on the
# candidate's, and the two compared (measure/compare.md, measure/pixels.md, screenshots under measure/).
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
mkdir -p "$LAB_OUT/notes"
stack_up_or_stop
lab_note "the pages at 1366 x 641 and on the phone, before and after"
lab_step measure-1366-and-phone - . bash .audit-lab/measure-run.sh 1366x641,phone390x844
notes_to_table "measure-$LAB_CHAIN.txt" "the measurement printed no findings: read logs/$LAB_CHAIN-measure-1366-and-phone.log"
