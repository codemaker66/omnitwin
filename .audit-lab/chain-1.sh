#!/usr/bin/env bash
# How long the opening show's plan takes, in Chromium with the CPU as it is and throttled four times, on the heaviest
# layouts there are: the 180-seat dinner, a buffet along the window wall, both together, and the dinner with a
# trestle and a lectern before each arch. Each is timed on the candidate, on the head before this change, and on the
# default branch's sources, twice each, in the order candidate, before, default, default, before, candidate, so that
# the order cannot decide it. No step judges a time: every step exits 0, and the figures are in the lines of each
# run's log that carry the words plan times followed by a comma.
set -u
. .audit-lab/lib.sh
. .audit-lab/times-lib.sh

lab_note "the runner: its cores and CPU, printed first; each run also prints it again with the browser's version"
lab_step runner-cpu - . bash -c 'echo "cores: $(nproc)"; grep -m 1 "model name" /proc/cpuinfo; grep -m 1 "cpu MHz" /proc/cpuinfo; uname -sr; node --version'
while IFS= read -r line; do lab_note "$line"; done < <(grep -a -E "^(cores|model name|cpu MHz)" "$LAB_OUT/logs/$LAB_CHAIN-runner-cpu.log" | cut -c1-200)
lab_step browser-setup - . bash .audit-lab/browser-setup.sh

lab_note "each run: the median, the 95th percentile and the slowest of fifteen timed runs after three to warm the code, per layout, with the CPU as it is (1x) and throttled four times (4x), and a digest of the plan's starts, which is the same where two runs planned the same show"
times_run candidate 1
times_run pushed 1
times_run master 1
times_run master 2
times_run pushed 2
times_run candidate 2
