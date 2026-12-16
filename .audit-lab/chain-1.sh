#!/usr/bin/env bash
# This head's planner: the named sessions told, each repair planted on its own seeds, then twenty thousand sessions
# counted, and twenty thousand more with nobody's link dropping.
set -u
. .audit-lab/lib.sh
. .audit-lab/common-steps.sh
NAME=this-head
MUST="$(must their-version "$THEIRS_SEEDS"),$(must yielded-removal "$YIELDED_SEEDS"),$(must unheard-reload "$UNHEARD_SEEDS")"
on_version "$NAME" this-head "" "$MUST" question-and-own-pieces-held-through-the-read 380 280
