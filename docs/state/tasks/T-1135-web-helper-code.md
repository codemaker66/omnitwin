# T-1135: web helper code that nothing uses

- Status: Done, in #868. Live since 29 December 2026, 09:57 UTC.
- Impact: 1. Effort: small. Dependencies: none. No change to what the site shows or does, no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026, second step after T-1131. The owner said yes on 28 December to taking out what it
  proved is not needed, in small steps, with the site looking and working the same.

## What went: 1,452 lines, in 79 files

All in `packages/web/src/lib` and its tests, but for one line of a page's test and two places in `docs/engineering/grand-hall-model.md`.

**First commit, 1,183 lines. The built site stays the same to the byte.**

- The measure of how much of the city shows through the hall's windows at night (`glass-structure.ts`), its test and the test's four picture samples.
  No product code and no tool ran it. The figures it gave stay in the note on the hall's model; how they were worked out stands in the
  file itself, which the last line of this page brings back.
- 29 functions, constants and types in 19 other files that only their own tests called, or nothing at all: a speech check for loudspeakers, a playback
  clock for the timeline, a wall offset for guide lines, a fit scale for the blueprint, and small ones like them.
- Banner comments, and comments that only say again what the next line says. Comments that give a reason, a source, a measurement or a trap stay.

**Second commit, 269 lines. The built bytes change; what a visitor sees and does does not.**

- Fields that were worked out and handed over, and that nothing read: spacing figures of a banquet plan, capacity figures, a flow panel's disclosure
  text, the AV count of a share summary, two of an evidence pack, a ring's own label, a flag that was always false, a portrait's width and height, a
  fixture file's revisions and raw channels, performance budgets, the reason of a work budget, a mark on the timeline, and facts of the internal demo
  page that no screen shows. Two spring presets with no user.
- A second path in the theatre fill for a room without doors: the general path gives the same rows.
- Checks that repeat one made just before: early returns that give what the general path gives, a skip for repeated table ids that are made anew at
  each press, a check for an empty word that cannot be empty, a return after a switch that covers every case, two copies of a list that is a copy.

32 lines are written back shorter, because what went stood in the middle of a line. Five of them are product code; the others are imports, comments and
tests.

## How it was shown that nothing uses them

- Each name was searched for in the whole repository: code, tests, tools, workflows and living notes. Outside its own file and test only history names
  it. For each field, every place that takes the object was read.
- First commit: each of the 29 product files that stay was built alone with the site's own bundler, before and after, with the names the product
  imports as its way out. 29 of 29 are the same to the byte.
- Second commit: the theatre path, the early returns, the skipped ids and the copied lists were run before and after on made-up input: 65,650 theatre
  plans, 6,000 floors with their clearance rings, 6,000 guest lists and 12,000 lists of the flow panel. No difference. The theatre fill would differ
  only for a number of guests between 0 and 1, and the field takes whole numbers from 1. The other checks were followed by reading.
- No open request changes one of these files.

## Left in, and why

- 30 of the 97 places that the reading named in this folder: another change is at work in the file, or the cut would need lines written anew, or the
  code is a guard, or its comment gives a reason after all. Three more were no longer there.
- 14 files that belong to the 3D view (331 lines: the photograph's lift worked out a second time, a texture that nothing draws, a setting that is read
  and ignored). A change there asks for the check on a real graphics card, so they go with the next step for the 3D parts.

## Test cases

64 cases went with the code they called, as the runner counts them: 54 in the first commit, 10 in the second (six written ones, and four rows of two
tables that run once for each spring preset). In the other tests only the lines that read a removed field changed. No rule of the product lost its
test. Two numbers were held less closely afterwards: the smallest floor area per guest at round tables (1.1 square metres), which T-1139 holds from both
sides again, and the 80 milliseconds before the note on a set of tables that does not fit, which T-1138, the step after it, holds again.

## Checked

On one of GitHub's machines, on these two commits:

- The site was built three times: without the change, with the first commit, and with both. With the first commit all 2,787 files are the same to the
  byte. With both, ten scripts differ and are together 2,159 bytes shorter: the pages of the planner, the blueprint, the guest list, the hallkeeper
  and the internal demo, and what they share.
- `scripts/check.sh`: lint, types and the tests related to the change, 14,769 cases in 629 files. The types of all nine packages. The three tests of
  the built site.

Not looked at by hand: the pages themselves. The browser cases of the pull request open them.

To see a file again: `git show 68a0307b6897ef250fe29f77978b5adb0bf9cf80:<path>`. The measure of the windows was
`packages/web/src/lib/glass-structure.ts`.
