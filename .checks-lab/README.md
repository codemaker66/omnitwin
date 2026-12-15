# Planner checks lab (T-817)

Measuring only. This folder exists on instrument branches (`claude/t817-checks-lab-*`) and is never merged.

`.github/workflows/planner-checks-lab.yml` runs the four parts of `plan.json` on hosted runners at the pushed commit: the web tests named in
the lists, lint and typechecks, and the same tests against copies of the code with one decision changed, as `faults.json` describes, to show
that a test fails when the code is wrong. `run.mjs` puts the checkout back after every one.
