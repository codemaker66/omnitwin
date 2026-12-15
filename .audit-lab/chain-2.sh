#!/usr/bin/env bash
# Evenings drawn at random on one booking, moved by hours and put off by weeks: the ribbon must stay true, come to rest
# and work. Some of the same evenings on the ribbon before show what such evenings are able to find.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

evenings one-booking "one booking" 480
evenings put-off-by-weeks "a booking put off by weeks and brought back" 480
evenings one-booking-before "one booking" 100 before
evenings put-off-by-weeks-before "a booking put off by weeks and brought back" 100 before
