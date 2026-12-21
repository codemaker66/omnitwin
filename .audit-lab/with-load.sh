#!/usr/bin/env bash
# Runs the command given (from the repository root) with the load of the first step that saw the failures beside it.
# bash .audit-lab/with-load.sh <command...>
set -u
. .audit-lab/load.sh
load_start
# let all three get going before the first run
sleep 60
"$@"
status=$?
load_stop | tee -a "$LAB_OUT/notes/load-counts.txt"
exit $status
