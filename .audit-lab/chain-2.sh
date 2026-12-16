#!/usr/bin/env bash
# The pull request's planner as pushed, under this head's sessions and stand-in: the same steps as chain-1.
set -u
. .audit-lab/lib.sh
. .audit-lab/common-steps.sh
PUSHED=7e059547e6108d14f2bf7518018982d786ae2ca8
MUST="$(must their-version "$THEIRS_SEEDS")"
on_version pushed "$PUSHED" "$PUSHED_FILES" "$MUST" question-and-own-pieces-held-through-the-read 380 280
