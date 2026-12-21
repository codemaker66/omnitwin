#!/usr/bin/env bash
# The Diary board's test file thirty times, each run beside two other vitest processes that run the rest of the web
# suite without a break. Exits 0 when all thirty pass.
set -u
. .audit-lab/lib.sh
mkdir -p "$LAB_OUT/notes"
lab_note "the Diary board's test file, thirty runs one after another beside two other vitest processes; each run's output in notes/busy-run-N.txt, how long each took and how many rounds the others had finished in notes/busy-timings.txt"
lab_step busy-thirty-times - . bash .audit-lab/busy-repeats.sh
lab_note "counts: $(cat "$LAB_OUT/notes/busy-counts.txt" 2>/dev/null | tr '\n' ';')"
