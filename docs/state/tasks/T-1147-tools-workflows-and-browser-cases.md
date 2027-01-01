# T-1147: tools, workflows and browser cases lose what nothing uses

- Status: Done, in #876. Live since 29 December 2026, 13:23 UTC.
- Impact: 1. Effort: small. Dependencies: none. What the site and the API do stays the same; no migration, no setting. The API is still built and started
  anew after the landing, because ten of the files stand under `tools/twin-forge`, a folder that Railway watches.
- Source: the reading of the whole code from 24 to 26 December 2026. This step had 149 of its findings: 56 are done, 9 in part, 84 stay.

## What went: 610 lines in 84 files

652 lines out, 42 written back (shorter imports, comments that named what went). Each row is one commit of the request, which lands as one; a row can be
taken back alone with the request's own commit.

| What | Lines | Where |
| --- | --- | --- |
| Test lines that repeat another, two cases that asked nothing of our code or asked it twice, screenshot switches of finished reviews, banners | 166 | `.github/`, `packages/web/e2e`, `packages/web/scripts`, `packages/web/server`, the poster pages' comments, the tools' tests |
| Switches, helpers and names that nothing uses, with the three cases of one of them | 289 | `planner-tour.mjs`, `frame-budget-pass.mjs`, `verify-api-native-image.mjs`, the poster viewer, `tools/xgrids-lcc2`, `tools/xgrids-xbag`, `tools/grand-hall-survey`, `tools/surveyed-rooms`, one file of `tools/twin-forge` |
| Lines in the survey scripts that repeat what is already so | 29 | `tools/grand-hall-survey`, `tools/surveyed-rooms` |
| The forge's "already there, skip it" branches | 29 | `tools/twin-forge` |
| Two special cases for very short scanner walks | 15 | `tools/xgrids-lcc2/src/walk-path.ts` |
| A margin on the platform page that another rule sets to nothing | 1 | `packages/web/public/platform/styles.css` |
| Style lines and an empty wrapper on the poster pages | 13 | `packages/web/public/posters`, `posters-weddings`, `posters-corporate-tours` |
| The drawing tool's wrappers in the printed leaflet | 5 | `packages/web/public/trades-house-media/leaflet.html` |
| Twelve colours written three times | 25 | `tools/set-down-listening/page.html` |
| The coarser way of choosing each wall block's photograph, for a SciPy older than 1.4 | 25 | `tools/grand-hall-survey/label-views.py` |
| Six lint rules that the presets set already, two exceptions that nothing needs | 13 | `eslint.config.js` |

Nine test cases went, each with the reason in its commit. No whole browser case went, so the four files that count them stay as they are. No limit was
lowered, and nothing that refuses something was taken out of a check.

## What stays, and why

- 21 findings in `tools/credit-runner`, which is in use.
- 7 in the hall's old build, which leaves whole once the new way is proven to give the same hall.
- 6 that ask for one shared piece in place of two copies: a job of its own, with new lines.
- 2 in `.github/gpu/verify-receipt.mjs`: a command line that nobody runs and a line of comment (19 lines). A change to that file owes a run on the real
  graphics card, so they go with the next change that owes one anyway.
- 5 whose files wait for the owner's answer, and 1 (`infra/runpod/bootstrap.sh`) about which the owner has not been asked.
- 42 by judgement. The larger ones:
  - The only browser case on the list (a plan sent again after changes were asked for). The page test that was named as its other place puts in its own
    answers.
  - In `verify-receipt.mjs`, the refusal of an object with an odd prototype. No JSON can make one, but no other line refuses it.
  - In `verify-api-native-image.mjs`, the count of 13. It alone notices when a case is dropped from the image check.
  - The older inline form of the Trades Hall page's block (`prepare-cms-embed.py`): somebody may still paste it by hand.
  - Everything in the scripts of the published hall, street and rooms that would have needed more than a shorter import, comment or line, or that changes a
    file they write.

## How it was shown that nothing changes

- Names: each name that went was searched for in the whole tree, and each switch also in the history of every branch since October. A program compared, for
  every changed script, the names that are read with those that are there.
- The scripts that made the hall, the street and the rooms were not run on the real scans. For them: the tests on made-up rooms, 29 scripts started before
  and after in empty folders (the same words, the same end), 60 made-up walls for the choice of the photographs (the same answer each time), and reading.
- Walks: 63,000 made-up walks through three functions, before and after: the same answers. In 638 of the 189,000 one nought has the other sign, which the
  written file does not show.
- Lint: the whole resolved settings of each of the 4,778 script files, before and after. 4,772 are the same; the other six are stricter by one rule each,
  and clean.
- The listening page: all 30 values (colours, a shadow, typefaces, motion) worked out for a light and a dark computer, without a mark on the page and marked
  light or dark: the same.
- The forge: the full forge, the only command that calls these steps, builds in a new empty folder, so they cannot find a file that is already there. The two
  other commands work in a copy of the bundle and do not call them.
- The pages that change were drawn before and after in a browser: `/platform/`, the three poster pages (also with a poster opened, and `/posters/` with each
  filter), the leaflet and the listening page, at the size of a phone and of a computer, light, dark (not the leaflet, which has no dark colours) and for print.
  In all 50 looks every box and every line of text stands in the same place. In 41 the picture is the same dot for dot; in the other nine it differs only by the
  browser's own ring over a film that is still loading (three), by the loading time that the listening page shows (five), and by one step of 255 in the
  leaflet's photograph (one). The old leaflet, drawn ten times, differs from itself as much or more: nine drawings by one step, one by up to 78. As a control one
  thing on each page was moved on purpose: noticed in all 50. The leaflet still prints on two pages.

## Found on the way, not mended

- `prepare-cms-embed.py --external-only` stops on a fresh clone: it looks at the size of a file that Git does not hold and that this switch does not write.
- `planner-held-notes.spec.ts`: a comment names `public-configs.ts` as the place of a sentence that is in `packages/api/src/lib/guest-plan-notes.ts`.
- `tools/xgrids-lcc2/src/stage.ts`: a comment says that a level-of-detail tree is kept when a descriptor is written again. The next `stage` run drops it.
- `tools/xgrids-xbag/tests/test_xbag_colmap.py`: the last class stands after `unittest.main()`, so running the file by itself leaves it out, and the cause
  that it names has since been refuted.
- `verticalRoomSpan` with no data is asked by no test. The case that went stood under its heading but asked another function.
- The same function can take a room for a slab: an evenly scanned made-up room of 3.4 m comes out 7 cm high, before and after. The note that warned of it went
  with the second span mode; one sentence at `denseSpan` keeps the warning.
- `/posters/` tells screen readers "Final 18 selected posters"; the page shows 32.

## Checked

- Before the request, one file at a time: the changed tests of the workflows' scripts, of the poster pages, of the two scanner tools, of the forge and of the
  rooms' Python (`test_static` and `test_units` 184, `test_gates` 78, `test_small_room` 16), all passed. The six files that get a stricter lint rule: clean.
- The request's own run is the full one, because the lint settings change: every type, the whole lint, every suite, every browser case, the API's image check
  and the rooms' Python.
- Not run: the survey scripts on the real scans, and the long local test of the hall's survey scripts (`test_gh_scripts`), which is not part of the run either.

To see a file as it was: `git show 17577d9063d13304376fc75eb523472cc132cc0c:<path>`. It lands as one commit; going back is a plain revert of that one.
