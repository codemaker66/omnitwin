#!/usr/bin/env bash
# Evenings drawn at random on one booking: the ribbon must end true, at rest and working. The same evenings on the
# ribbon a commit earlier show what such evenings are able to find.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

evenings one-booking "one booking" 600 540
evenings one-booking-before "one booking" 200 240 before
evenings changing-rooms "one confirmed booking that changes rooms" 400 420
