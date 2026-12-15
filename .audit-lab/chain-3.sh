#!/usr/bin/env bash
# Evenings drawn at random on two bookings of one event: in two rooms at the same hours, one of them put off by weeks,
# and twice in one room.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

evenings two-rooms "two rooms at the same hours" 400
evenings one-of-two-put-off "one of two bookings put off by weeks and brought back" 480
evenings one-room-twice "two bookings in one room" 300
evenings one-of-two-put-off-before "one of two bookings put off by weeks and brought back" 100 before
