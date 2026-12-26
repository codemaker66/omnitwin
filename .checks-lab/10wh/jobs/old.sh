#!/usr/bin/env bash
# The whole opening filmed frame by frame on an old phone's line, in Safari's engine: is the hall ever dark again once a part of it has been on the screen?
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"; source "$LAB/pub/ways.sh"
wire lab $(line_for oldphone); film oldphone 6 || exit 1; du -sh "$LAB/results"; true
