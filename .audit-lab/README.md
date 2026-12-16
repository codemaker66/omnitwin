# Audit lab (T-798)

Measuring only. This folder exists on instrument branches (`claude/audit-t798-instrument-lab-*`) and is never merged.

`.github/workflows/audit-instrument-lab.yml` runs each `chain-<n>.sh` here on a hosted runner, at the pushed
commit, against a PostgreSQL service container of the job. A chain runs this repository's own test files. Some
steps first change one place in the job's checkout, as `faults.json` describes, to show that a test fails when
the code is wrong; `lib.sh` puts the checkout back after every step. The logs and a results table are kept as the
run's artifact for 14 days.
