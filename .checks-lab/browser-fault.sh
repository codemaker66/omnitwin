#!/usr/bin/env bash
# One planted mistake against the browser case that should catch it. Exit 0: caught. The checkout is put back either way.
#   bash .checks-lab/browser-fault.sh <fault name> <part of the case's name>
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "for a hosted runner only"; exit 2; }
node .checks-lab/plant.mjs "$1" || exit 2
PART=2 SPECS="planner-opens-in-studio" bash .checks-lab/e2e.sh "fault-$1" -g "$2"; ran=$?
git checkout --quiet -- packages
if [ "$ran" -eq 0 ]; then echo "$1 SURVIVED"; exit 1; fi
echo "$1 caught (the case's own words are in its log)"
