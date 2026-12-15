# Planner checks lab (T-817)

Measuring only. This folder exists on instrument branches (`claude/t817-checks-lab-*`) and is never merged.

`.github/workflows/planner-checks-lab.yml` runs the four parts of `plan.json` on hosted runners. Here they build the web app and open it in
Chromium, drawing in software, against a stand-in API held in memory: nothing is written to any server. `failure-matrix.mjs` asks what
happens to a person's work when a save is slow, fails or clashes, or the page goes. `plan-will-not-open.mjs` walks the screen of a plan
whose read fails.
