# T-1141: old papers and July's floor experiment leave the code

- Status: In review, in the pull request that adds this file.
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
give the same hall.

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
