# Planner checks lab (T-817)

Measuring only. This folder exists on instrument branches (`claude/t817-checks-lab-*`) and is never merged.

The new cases run on the code before the change, where they must fail; then the sheet's own test files, lint, types and every web test file
that mentions the sheet, the planner's page or a router, on the change; copies of the code with one decision changed, which the tests must
notice; and the browser's Back with words typed and not saved, in a browser on a laptop and two phones, before and after, against a stand-in
API held in memory.
