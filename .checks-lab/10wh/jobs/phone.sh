#!/usr/bin/env bash
# The same on a present phone's line.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"; source "$LAB/pub/ways.sh"
wire lab $(line_for phone); film phone 10 || exit 1; du -sh "$LAB/results"; true
