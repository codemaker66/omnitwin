#!/usr/bin/env bash
# The pages in Chromium at 1536 x 704 and 1920 x 953: the live stack, the made-up data, every page measured
# on the default branch's web sources and on the candidate's, and the two compared.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
mkdir -p "$LAB_OUT/notes"
stack_up_or_stop
lab_note "the pages at 1536 x 704 and 1920 x 953, before and after"
lab_step measure-1536-and-1920 - . bash .audit-lab/measure-run.sh 1536x704,1920x953
notes_to_table "measure-$LAB_CHAIN.txt" "the measurement printed no findings: read logs/$LAB_CHAIN-measure-1536-and-1920.log"
