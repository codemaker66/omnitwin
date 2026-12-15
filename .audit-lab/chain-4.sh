#!/usr/bin/env bash
# Evenings drawn at random on options that are released, booked again and confirmed while the person works.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

evenings options-come-and-go "options that come and go" 600 600
evenings options-come-and-go-before "options that come and go" 200 300 before
