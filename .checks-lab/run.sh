#!/usr/bin/env bash
# T-1080: can files fetched ahead be called off at a press, and what does it cost?
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab
timeout 600 node "$LAB/cancel.mjs" "$WEB" "$OUT/dist" 2>&1 | cut -c1-400; echo "LAB exit ${PIPESTATUS[0]}"; rm -rf "$OUT/dist"
