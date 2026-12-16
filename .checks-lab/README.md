# Planner checks lab (T-817)

Measuring only. This folder exists on instrument branches (`claude/t817-checks-lab-*`) and is never merged.

The new cases run on the code they answer for, where they must fail: the cases of the release review on the reviewed code, and the change's
first cases on master. Then the nearest test files, lint, types and every web test file that mentions the editor's store, its bridge, the
room's size or the gangways, on the change; copies of the code with one decision changed, which the tests must notice; and a table moved in
the 2D plan, in a browser, before and after, against a stand-in API held in memory.
