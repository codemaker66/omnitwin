#!/usr/bin/env bash
# The whole opening on an old phone's line in Safari's engine, frame by frame: does decoding="sync" matter by itself once decode() has gone?
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"; source "$LAB/pub/ways.sh"
wire lab $(line_for oldphone); film oldphone 12 || exit 1; du -sh "$LAB/results"; true
