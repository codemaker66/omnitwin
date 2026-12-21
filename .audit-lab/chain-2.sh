#!/usr/bin/env bash
# The same timing as the first chain, on another runner and in the opposite order: default branch, before, candidate,
# candidate, before, default branch. No step judges a time: every step exits 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/times-lib.sh

lab_step runner-cpu - . bash -c 'echo "cores: $(nproc)"; grep -m 1 "model name" /proc/cpuinfo; grep -m 1 "cpu MHz" /proc/cpuinfo; uname -sr; node --version'
while IFS= read -r line; do lab_note "$line"; done < <(grep -a -E "^(cores|model name|cpu MHz)" "$LAB_OUT/logs/$LAB_CHAIN-runner-cpu.log" | cut -c1-200)
lab_step browser-setup - . bash .audit-lab/browser-setup.sh

lab_note "each run: the median, the 95th percentile and the slowest of fifteen timed runs after three to warm the code, per layout, with the CPU as it is (1x) and throttled four times (4x), and a digest of the plan's starts"
times_run master 1
times_run pushed 1
times_run candidate 1
times_run candidate 2
times_run pushed 2
times_run master 2
