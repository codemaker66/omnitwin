# Planner checks lab (T-817)

Measuring only. This folder exists on instrument branches (`claude/t817-checks-lab-*`) and is never merged.

The new cases run on the code before the change, where they must fail; then the nearest test files, lint, types and every web test file that
mentions Send, on the change; copies of the code with one decision changed, which the tests must notice; and Send pressed from
the keyboard in a browser over a slow save and a refused one, before and after, against a stand-in API held in memory.
