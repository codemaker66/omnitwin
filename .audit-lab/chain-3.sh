#!/usr/bin/env bash
# The default branch's planner, under this head's sessions and stand-in: the same steps as chain-1. Its sessions play
# otherwise from the first save of a new piece, so no named seed is required to count here.
set -u
. .audit-lab/lib.sh
. .audit-lab/common-steps.sh
MASTER=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
on_version default-branch "$MASTER" "$MASTER_FILES" "" - 380 280
