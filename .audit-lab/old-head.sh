#!/usr/bin/env bash
# Runs a command on the files of the head before the six changes, which is not public: its changes to those files
# travel here as a patch without context, applied for this step only (the step puts the checkout back).
#   bash .audit-lab/old-head.sh <api|web> <directory from the root> <command...>
set -u
side="$1"; dir="$2"; shift 2
if ! git apply --unidiff-zero ".audit-lab/probes/old-head-$side.patch"; then
  echo "Error: the old head's $side files could not be taken"
  exit 3
fi
git diff --stat
cd "$dir" || exit 3
"$@"
