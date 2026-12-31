# T-1141: old papers, July's floor experiment and the old way of building the hall's model leave the code

- Status: In review, in two pull requests. The first is live since 29 December 2026, 10:35 UTC (#873). This is the second, the old way of building the hall's model: its section stands at the end.
- Impact: 1. Effort: small. Dependencies: none. What the site and the API do stays the same; no migration, no setting. The API is still built and started
  anew after the landing, because nine of the files stand under `tools/twin-forge`, a folder that Railway watches.
- Source: the reading of the whole code from 24 to 26 December 2026, and the owner's answer of 27 December. Asked about "the April sales brief and the
  reviewer's report, April's diagrams, July's floor experiment, two finished plans and the old way of building the hall's model", the owner chose to take
  them out.

## What went: 21 whole files, 9,704 lines

| What | Lines | Where |
| --- | --- | --- |
| The April sales brief, taken off the site with T-097 | 2,045 | `docs/private/briefs/trades-hall-2026-04-27/index.html` |
| April's report for an outside reviewer | 248 | `ACQUISITION_CLOSEOUT.md` |
| April's diagrams, which had fallen behind the system | 1,702 | the eight files of `docs/diagrams/` |
| Two finished build plans: the planner's cockpit, October's hallkeeper sheet | 1,056 | `docs/superpowers/plans/2026-06-13-planner-cockpit.md`, `2026-10-18-hallkeeper-sheet-redesign.md` |
| July's floor experiment, which drew the hall's floor from the survey photographs | 4,653 | in `tools/twin-forge/e57-scripts/`: `floor_atlas.py`, `floor_atlas_build.py`, `floor_polygon.py`, `atlas_export.py`, `atlas_provenance.py` and their four test files |

Three papers changed with them, in four places: the protocol in `docs/state/tasks.md` no longer sends anybody to the task graph, T-097 says that the archive
copy has left, D-071 says that its diagrams have, and one strategy paper loses a pointer.

## Why more lines than the owner was told

The owner was told 8,300 lines, with the old way of building the hall's model among them. That figure counted the files that were read as code, each line
once: the brief 2,045, the experiment 3,846, the old way of building the hall 2,457. The reviewer's report, the diagrams and the two plans were named in the
same question, but as papers beside the code they were counted apart: 3,006 lines. Of the experiment's 4,933 lines, 1,087 stood under other findings too, and
280 left with T-1131. So this step has 2,045 and 4,653 and 3,006 lines: 9,704.

Nothing goes that was not named to the owner. The old way of building the hall's model is not part of this step: it goes last, once the new way is proven to
give the same hall. That is the second step, below.

## What the floor experiment found

No other paper tells it. The experiment laid 40 scans over one another into one picture of the Grand Hall's floor, 22 by 17 metres, with about 20 looks at each
point. Two things spoilt the picture, and both were measured:

- The chandeliers are reflected in the polished floor, in another place for every scan. The program therefore turns looks that are too bright away more
  strictly than looks that are too dark.
- Each scan's floor height is out by about 13 to 15 mm, and a flat ray turns that into 18 to 36 mm sideways. The program moves the scans until they agree,
  which passes its tests on made-up floors.

The program that would have laid the picture into the tour was called by nothing but its test and left with T-1131. The commits 1a37ef87de4, 51f5be2a604,
e2aa5446710, e25fdcdd3ed and 87da7f63255 tell the rest.

## What stays

- The old public address of the brief leads to the front page as before: its rule in `vercel.json` stays, and so do its two tests, `private-brief.spec.ts` and
  `public-claim-guard.test.ts`, which never opened the file.
- Some forty smaller papers and scripts, each for a reason that the reading wrote down. The sales deck and the weddings poster page, which belong to another
  question, stay too.
- D-071, which proposes the diagrams, keeps its status. D-019, which is accepted, still names the brief.
- The line for `ACQUISITION_CLOSEOUT.md` in `.dockerignore`. It has no effect, since `*.md` above it covers the file already, and goes with the next change of
  that file.
- A comment in `packages/web/src/twin/measure/measure-math.ts` that names `floor_atlas.py`. It goes with the next change of the tour.
- The row of T-669, which still says that its plan is in `docs/superpowers/plans/`.
- The session logs, `docs/reports/slice-6-report.md` and the row of T-425, which name the diagrams; some of the logs also name the brief and `floor_atlas.py`.
  They are history.

## How it was shown that nothing uses them

- Every file name was searched for in the whole tree: code, tests, tools, workflows and papers. What still names one is listed above.
- The five programs import each other and `nadir_fill.py`; no other program imports them. `tools/floor-skin/build_floor_skin.py` reads an entry that is called
  `floor_polygon` too, but in the `floor.json` of September's floor research, which the experiment never wrote.
- What the experiment shared with the tools that stay keeps its own tests: the shadow check of `nadir_fill.py` in `test_nadir_synthetic.py` ("mesh occlusion
  rejects blind donor"), the picture grid of `extract_equirect_v2.py` in `test_nadir_vs_extractor.py`.
- The experiment's 43 cases run only when somebody starts one of their files by hand. CI loads the files and finds no case in them that it could run.
- No waiting branch changes one of the 21 files. The whole experiment stands only in master's history (below). Its first version, three of the nine files, is on
  `codex/floor-atlas-v1`; `rescue/floor-atlas-v1` has a later version of those three with a paper of its own, `FLOOR_ATLAS.md`, that is not on master.

## Checked

On GitHub's machines, on one tree with the later parts of T-1132 (tests of the API that go):

- `scripts/check.sh`: passed. It looks at the packages that changed, and this step changes none.
- the types of every package: passed.
- the panorama tools as CI runs them: 8 files, 40 cases, passed. Their Python tests by hand, with CI's libraries: 9 on the geometry, 4 on the
  extractor, 16 made-up rooms, passed.

A reader who had not worked on it looked for every place that still names one of the 21 files, compared the files with every branch head known on the machine
where this was made, and counted again. All 21 may go, and nothing has to come back. The wrong sentences the reader found in the papers are put right.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`. Going back: a plain revert.

## The second step: the old way of building the Grand Hall's model

- Status: In review, in the pull request that adds this section.
- What the site and the API do stays the same. No published file changes; no migration, no setting.
- Source: the same answer of the owner, of 27 December. Its words: "The old way of building the hall goes last, once the new way is proven to give the same hall."

### What went: 19 whole files, and the parts of others that only they used

The step adds 1,115 lines and takes out 3,671: 2,556 fewer.

| What | Lines | Where |
| --- | --- | --- |
| The hall's own build command, the nine scripts that only it ran, the two lists of views it rendered from, and the script that wrote one of them | 1,043 | in `tools/grand-hall-survey/`: `build.sh`, `project-ceiling.py`, `project-dome.py`, `project-floor.py`, `fix-corners.py`, `render-depth.mjs`, `relief-mesh.mjs`, `pack-overhead.py`, `flatten-floor.py`, `pack-floor.py`, `views-walls.json`, `views-ceiling.json`, `wall-views.py` |
| The main parts of three scripts there; the functions that the build takes from them stay | 377 | `pack-atlas.py` (173 lines, now 42), `wall-depth.py` (158, now 28), `window-relief.py` (218, now 102) |
| The program and the tests that asked one thing: does the new build give what the old scripts give | 1,265 | in `tools/surveyed-rooms/`: `prove-build-identity.py`, `tests/test_gh_scripts.py`, `tests/run_old.py` |
| The parts of two others that did the same | 319 | `prove-grand-hall.py` (473, now 306) and `tests/synth.py` (267, now 115) |
| Eleven more cases that did the same | 139 | eight in `tests/test_units.py`, three in `tests/test_static.py` |
| A script that wrote a room's two lists of views, which the build's first step writes for a room it builds | 54 | `tools/surveyed-rooms/room-views.py` |
| A second way to type the build's own command, which could pass on only one of its options, `--publish` | 13 | `tools/surveyed-rooms/build-room.sh` |

The folder's `.gitattributes` went too: its one rule was for `build.sh`.

### Why the old way could go

Since November there have been two builds of one hall: the hall's own scripts, and the build that makes a surveyed room from a settings file. The second was written from the first and held to it
step by step on made-up walls, and the hall's settings to the numbers in the old scripts. What had never been done was the whole hall both ways from the real scan.

Now it has been. On 30 and 31 December 2026 both ways built the hall from the public scan, on one machine: first the commands of `build.sh`, one after another, from the code as it was before this step; then `build-room.py` with `grand-hall.room.json`,
from the code of this step. Neither was given a folder to publish into, so nothing that the site shows was touched, and each made its own window glass and its own wall relief. Then `prove-build-identity.py`, the program that goes with this step, set the two work folders side by side: 831 files, none different.

- 200 of the 831 are the scan's own files. The new way took them from the old one's folder, so that both started from the same.
- 631 were made by each way for itself. A second look, by a separate script that compares nothing but bytes, found 615 of them the same to the byte: every depth map, every rendered view, every array, every picture, the 462 close-up tiles and the relief. The other 16 are 14 reports, in which
  only the seconds and the memory of the run differ, and the two lists of views, in which only the line ends do.
- The new way writes 12 more files, its settings and its records. There is nothing in the old way to hold them against.

The files that the site shows today were held against the same two builds. 464 came out the same (one of them, the tiles' index, but for line ends) and eight did not: the walls, the ceiling and the dome in both sizes, the floor in the larger one, and the relief. The walls and the relief cannot be the same,
because the published ones hold an older glass mask and an older relief; with the published glass laid into the walls' picture that the build made, both of its sizes are the published files to the byte. Ceiling, dome and floor differ by less than one step of 255 on average and by 19 at most. Both ways give these eight files alike, to the byte, so the difference does not come from the way of building. What it does come from
was not looked into; `tools/surveyed-rooms/README.md` names what to look at first, the versions of the libraries and the renderer. Three more published files, the two pictures beyond the doors and the first-floor plan, belong to neither build. The published files stay as they are.

### What stays

- `tools/grand-hall-survey` itself. The build runs its other scripts, for the two rooms it builds, the Grand Hall and the Saloon. The Reception Room and the Robert Adam Room it refuses, as before: their settings hold things that it cannot build yet.
- `prove-grand-hall.py`, which holds the hall's settings to the web app and to the scripts that stay: 110 values. The scale of the atlas and the place of each wall in it are now held to the web app's `hall-atlas.ts`, and the names of the
  published walls, ceiling, dome and relief to `hall-survey-files.ts`; before, they were held to the old scripts. The floor's two names and the folder of the close-up tiles are held by a case of `test_static.py`.
- Four notes in `grand-hall.room.json` that name old scripts as the source of a number, and its two `file` entries, which nothing reads any more. The build writes the settings' checksum into its record, so the file stays as it is.
- Four comments and one line of source text in the web app's hall that name `pack-atlas.py`, `wall-depth.py` or the old folder: `hall-doors.ts:151`, `hall-spec.ts:270` and `:287`, `hall-relief.ts:8` and `__tests__/hall-wall-body.test.ts:173`. They go
  with the next change of the hall's 3D code. The numbers they speak of are the `edits` in `grand-hall.room.json`.

### How it was shown that nothing uses them

- Every way into the old folder was followed: scripts loaded by their path, functions taken out of a script's text, values set from outside, `node` calls, tests, workflows and papers. What still names a file that went is listed above; the task
  records and session logs are history.
- The build's list of commands and its plan were printed for all four rooms before and after: the same, line for line, the refusal of two of them included. The code of the build's own steps is the same as before; only comments changed.
- One thing changed for a script that somebody starts by hand: `project.py` reads the views from the work folder's `views/`, where the build writes them. It read them beside itself, where the two lists lay. A new case holds it.
- Each number of the hall that stood in an old script stands in `grand-hall.room.json` or in the build's steps (`roombuild/`).

### What the old tests asked, and who asks it now

Most of the comparing cases said only "new equals old", and for several of the build's steps no other case asked for a right answer. So 30 new cases came first, on the code as it was. Their answers are worked out by hand, or taken
down from the old scripts before they went, where the case says so. Then the code was broken on purpose, one fault at a time: all 139 faults of a first round turned a case red (134 of them in the build's steps, 5 in the proof program and in scripts that are run by hand). A second round, most of it by a fresh reader, showed where the cases were too loose, and they were sharpened: 82 of its 110 faults turn a case red now, and the other 28 are the losses named below. And 53 of the hall's settings that had stood in the old scripts were changed one at a time: each change turns a case red. The canvases step gained most: until now only its refusals were tested, and now a made-up varnish is measured and taken off.

What is lost: the new cases are looser than a comparison to the byte. No case notices now, and only setting the two builds side by side by hand could:

- many a changed threshold or filter size in the windows' glass and depth, in the corners, and in the floor's dark spots;
- relief that is clipped before its holes are filled, a changed limit at a wall's ends, the row that holds the relief at floor and ceiling a centimetre off, or a relief patch a centimetre out of place;
- a corner's end one column out;
- the width of a photo patch's seam on the 2.5 mm orthophoto.

No case notices either, as before, which all-glass tiles are left out of the walls' close-up pictures.

### Checked

- The room tools' tests that CI runs: 282 cases, 1 skipped (it needs the scan's manifest). Before this step: 262, three skipped.
- A small made-up room built through every step: 16 cases, all green.
- The old comparisons (12 cases) once more beside the first 25 of the new cases, before they went: green.
- `prove-grand-hall.py`: 110 comparisons, none differs; with a wrong atlas size it says NOT PROVED.
- On Linux, on GitHub's machines, on one tree with every finished step of the clear-up, this one among them: the room tools' tests (282 cases, 1 skipped), the made-up room (16 cases), `scripts/check.sh`, and the lint and the types of every package.
- One of the 205 tests of the workflows' own scripts was red there: it reads every workflow file, and those machines bring one of their own, which is not in the
  repository.

### The way back

The hall's walls, close-up tiles, relief, ceiling, dome and floor, as the planner shows them today, were made by the old way; the pictures beyond the doors and the first-floor plan by scripts that stay. Commit
`2a0a257d0264c325510dcb325f1d1937cc083cef` of master, of 31 December, still holds all of the old way, as it was run for the comparison above. To build the hall as it was built:

    git worktree add <folder> 2a0a257d0264c325510dcb325f1d1937cc083cef
    cd <folder> && pnpm install --frozen-lockfile
    bash tools/grand-hall-survey/build.sh <work folder>
    bash tools/grand-hall-survey/build.sh <work folder> <folder>/packages/web/public/rooms/grand-hall/survey-2026-07-11

The first run fetches the public scan, takes hours, writes nothing outside the work folder, and makes its own window glass (2.1% less than the published) and its own wall relief. The second, in the same work folder, keeps the published glass and relief,
as the published files were made, and writes into that folder of the throwaway worktree. It cannot come first: it leaves out the step that measures the windows, whose result it needs. Both call `python3`, with numpy, scipy and Pillow, and
need Chromium for Playwright. What the first run does was run for the comparison above, command by command; `build.sh` itself, the second run and the first two lines were read, not run.

To see a file again: `git show 2a0a257d0264c325510dcb325f1d1937cc083cef:<path>`. Going back: a plain revert of the whole step.
