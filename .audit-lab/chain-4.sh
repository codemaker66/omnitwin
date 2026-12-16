#!/usr/bin/env bash
# Evenings drawn at random on options that are released, booked again and confirmed while the person works, and on one
# confirmed booking that changes rooms.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

evenings options-come-and-go "options that come and go" 660
evenings changing-rooms "one confirmed booking that changes rooms" 400
evenings options-come-and-go-before "options that come and go" 150 before
