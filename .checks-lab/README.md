# Planner checks lab (T-817)

Measuring only. This folder exists on instrument branches (`claude/t817-checks-lab-*`) and is never merged.

Three merged fixes of the planner read on the live site, read-only: the planner's own draft is answered in the browser by a stand-in, and every
other write is refused before it leaves the browser. The same presses are then made against a build from before the fixes, where each check
must fail, and against a build of the deployed commit, where each must pass.
