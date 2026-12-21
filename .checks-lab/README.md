# Bridge checks lab (T-923)

Measuring only. This folder exists on instrument branches (`claude/t923-checks-lab-*`) and is never merged.

Photographs of one planner screen: the web app is built for production and opened in Chromium, drawing in software, by a made-up member
of staff, against a stand-in API held in memory. Nothing is written to any server. The stand-in refuses anything it was not told about,
and the run then fails. Part 1 is this branch; part 2 is the head before this change; part 3 is the public master it stands on; part 4 is
this branch with a planted fault that tells the ribbon its strip's width late, run with the journey as it stood before and as it stands
now: both must fail, and the settle bound must be what fails the second.
