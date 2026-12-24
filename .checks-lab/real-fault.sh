#!/usr/bin/env bash
# One fault of faults.json, against the cases in the real engines. For a hosted runner's own checkout only.
#   bash .checks-lab/real-fault.sh <fault> <engine>...      Exit 1 when a case caught it.
set -u
if [ "${GITHUB_ACTIONS:-}" != "true" ]; then echo "this runs only on a hosted runner"; exit 0; fi
name="$1"; shift
node .checks-lab/plant.mjs "$name" || exit 0
LAB_OUT="" ; unset LAB_OUT
node .checks-lab/real-browsers.mjs "$@"; code=$?
git checkout --quiet -- packages
exit "$code"
