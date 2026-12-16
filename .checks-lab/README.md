# Planner checks lab (T-817)

Measuring only. This folder exists on instrument branches (`claude/t817-checks-lab-*`) and is never merged.

`.github/workflows/planner-checks-lab.yml` runs the four parts of `plan.json` on hosted runners: the new tests on the code before the change,
where they must fail; the tests, lint and typechecks on the change; copies of the code with one decision changed (`faults.json`), which the
tests must notice; and the planner in a browser, before and after, against a stand-in API held in memory.
