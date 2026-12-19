# Planner checks lab (T-817)

Measuring only. This folder exists on instrument branches (`claude/t817-checks-lab-*`) and is never merged.

The new cases run on the code before the change, where they must fail; then the nearest test files, lint, types and every web test file that
mentions the three Send buttons' homes, on the change; copies of the code with one decision changed, which the tests must notice; the
repository's own browser files that press Send, with the new case on the code before the change and on copies with one fault planted; and
Send pressed in a browser over a refused save and offline, before and after, against a stand-in API held in memory.
