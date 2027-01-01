# T-1131: leftover files that nothing runs

- Status: Done, in #866. Live since 28 December 2026, 19:59 UTC.
- Impact: 1. Effort: small. Dependencies: none. No change to what the site or the API does, no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026. The owner said yes on 28 December to taking out what it proved is not needed, in
  small steps, with the site looking and working the same.

## What went: 61 files, 10,524 lines

- Eight console logs and eight page dumps that a browser tool left behind in April (5,719 lines).
- Eight screenshot and probe scripts of the web app: for a page, a demo or pictures that are over, that can't pass any more, that judge nothing, or
  whose job another script does. The diary's picture check, the check for the 7 September demo, the assembly look, the booking-time ribbon's, the twin
  probe, the old landing page's, the eight staged captures' and the cutaway's. With them two script entries in `packages/web/package.json`, and a list of
  rows for two tables that stands beside each model already.
- The Grand Hall pilot of the reconstruction tool, finished in July: five files that import only each other, and their two tests. Its results in
  `docs/operations` stay.
- In the tour's tools: the read-back of the floor atlas that only its own test used, three scripts that only printed an error, and two finished scripts
  for the dollhouse mesh. Two hand tools of the surveyed Saloon that nothing names.
- The scripts for the withdrawn crest icon, one for a draft of the hall's own website, and an SVG and a script made by them.
- The July prototype of the floor, which stops with an error when it is opened.
- Eight decision records that were moved to `docs/architecture/adr` in April and left in the old folder too, with that folder's list; a state note and an
  inbox that were never filled; a note on choosing Spark, whose rules stand in `docs/engineering/native-splats.md`; an ignore file that nothing reads; the
  capture tool's index that nobody imports.

## How it was shown that nothing uses them

- For each file, one search over the whole tree for its path, its bare name, the names it exports and its script entry; and the same in what the waiting
  branches add. One waiting branch, T-1058's, takes out the same sixteen logs and dumps; no other changes one of these files.
- What only named them was put right: 23 files, 19 lines in and 27 out, words in notes and comments except for the two script entries, one line of
  `.gitattributes` and the list in one test. The four changed source files under `packages` are the same once comments are taken away.
- Each of the eight old decision records was read beside the one that replaced it: every decision, reason and figure stands there.

## Left in, and why

- The part lists of the generated furniture and their generator: a test opens the lists, and another expects the generator. They go with the generated
  shapes, later.
- The second copy of the tour benchmark under `.github/gpu`: three checks read its bytes. They need a sample of their own first.
- Two comments in the tour's own files (`PanoStage.tsx`, `twin-basis.ts`) still say `extract_equirect.py` for `extract_equirect_v2.py`. A changed line there
  asks for the check on a real graphics card, so they wait for a change that needs it anyway.

## Checked

On one of GitHub's machines, on these files, before the words of two notes were put right:

- The site was built twice, with the change and without it: 2,788 files, and every byte is the same.
- `scripts/check.sh` (lint, types and the tests related to the change), and the types of all nine packages.
- The suites of every tool, of the workflow scripts and of the Python guards, the tests of the built site, and those of the tour and the scripts. One case failed: it asks
  something of the test run's own workflow file, which is not part of this change.
- 16 cases went with their files: 12 of the Grand Hall pilot (the reconstruction tool has 358 now, 370 before), and 4 in Python for the floor atlas, which no job ran.

To see a file again: `git show 50e9b0a90509f3d0be38b9af70d7eed6aa77c14d:<path>`.
