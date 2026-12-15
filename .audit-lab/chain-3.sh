#!/usr/bin/env bash
# Evenings drawn at random on two bookings of one event, in two rooms at the same hours and in one room.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

evenings two-rooms "two rooms at the same hours" 600 540
evenings two-rooms-before "two rooms at the same hours" 200 240 before
evenings one-room-twice "two bookings in one room" 400 420
