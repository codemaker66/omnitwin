# House checks lab (T-924)

Measuring only. This folder exists on instrument branches (`claude/t924-checks-lab-*`) and is never merged.

It measures the read of one event's planning context (T-976): its new cases on the code before the change and on the change, the test files that import what it changed, typecheck and lint of the two packages, and its cases against copies of the code with one decision changed.
The event access and platform gates accept their databases on port 55477 only, so `gate-databases.sh` starts a second disposable PostgreSQL there; parts "a" and "b" of the plan are run from parts 3 and 4 with those gates' variables set, and their lines are in `results-a.txt` and `results-b.txt`.
