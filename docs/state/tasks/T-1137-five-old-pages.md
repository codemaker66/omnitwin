# T-1137: five old website pages leave the code

- Status: Done, in #872. Live since 29 December 2026, 10:18 UTC.
- Impact: 2. Effort: medium. Dependencies: none. What a visitor sees does not change; no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026, and the owner's answer of 28 December. Asked whether to take out five early versions of
  the website that nobody can open (The Rite, the Living Hall, Spotlight, the page for each room, and the front page's 3D walk), the owner said yes. A copy of
  their files and pictures of them were to be put aside first, and were.

## What they were

| Page | What it was | When visitors could see it |
| --- | --- | --- |
| The Rite, `/landing` | a dark opening with a flame that flickers as the pointer moves and a light that follows it, and the four main rooms one after another | 3 July to 26 September 2026; its first version was the front page from 20 April to 3 July |
| Spotlight, `/welcome` | the empty Grand Hall in the dark, and a light that shows the dressed hall inside it | the front page from 3 to 11 July 2026, at its own address until 26 September |
| Living Hall, `/living-hall` | the scanned Reception Room, moving as the visitor scrolls | 9 July to 23 September 2026 |
| A page for each room, `/venues/trades-hall/rooms/...` | a photograph, kinds of event and two or three buttons | 15 June to 23 September 2026 |
| A walk through the scanned Reception Room | a part of the front page of that time | 17 July to 23 September 2026 |

The dates are those on which each change went live. Since 26 September all four addresses have led to the front page (T-616).

## What went: 85 files, 9,902 lines, 52 files whole

1. The pages with their styles, their tests, the drawing of the scan on the room page and its request to the API: 65 files, 8,830 lines.
2. What they left in files that today's site is built from: twelve style rules, the words of The Rite, the list of rooms for the room pages, and two still
   pictures of the walk that the project had drawn itself: 13 files, 916 lines.
3. The API's address `GET /assets/runtime-packages/public-room-visual`, which gave the room pages one fixed answer, "no picture from the scan is
   available": 7 files, 156 lines.

## What stays

- Every old address. `/landing`, `/welcome`, `/living-hall` and the room addresses lead to the front page as before (`router.tsx`, `vercel.json`).
- The page at `/demo`, and the old Craft quiz until its successor is there.
- `rite-copy.ts` and `trades-hall-room-showcase.ts` in short form, and `useReducedMotion.ts` with a shorter comment: the live pages and the planner use what is
  left in them.
- Every scan and every photograph. `grand-hall-dark.jpg`, which only Spotlight showed, stays because the original it was made from was not found.
- `state/capture_log.json`, the record of the scans. Only the Living Hall's test read it; it stays because it says where the raw scans are.
- The hall's room tone in `sound-registry.ts`, a sound that only The Rite could play. Nothing plays it now. Waiting work changes the line beside it, so it
  goes later.

## How it was shown that nothing uses them

- No route drew one of the pages, and nothing that stays imported one of the 52 files that went. Each file, class, name and picture was searched for in the
  whole tree: code, tests, tools, workflows and living notes. What still names them is history, Studio's built copy, two checks that the walk is absent, and a
  few comments, most of them named below.
- The site was built three times on one of GitHub's machines: before, with the first part, and with all of it. The first part changes no byte of its 2,787
  files. All of it changes 23: two pictures are gone, nine scripts and one style sheet are shorter, and eleven pages lose the same 38 bytes in their head,
  the name of the file with the rooms' measurements, which they fetched ahead only because The Rite's words took the hall's size from it.
- Then `/`, `/fresh`, an address that does not exist, `/privacy`, `/terms` and a room's address were opened in a browser at the size of a phone and of a
  computer, before and after: the same words, the same styles on every element, and no pixel different. The front page fetches one file less, and about
  15 KB less in all. `/landing`, `/welcome`, `/living-hall` and two room addresses ended at the front page before and after.
- The API's address was asked by the room page alone. Outside the API itself and four dated notes, four files name it in the 3,831 branches of the last three
  weeks, here and on GitHub (3,443 different names): the page, its request, its test and a stand-in in a measuring script. All four are part of this change.
  The new planner, the tools and the browser tests do not name it.
  The error log, which keeps one request in ten, holds none for it in the last 30 days. A tab that still has a room page open from September gets a 404 when
  it asks again, and then says in its own words that there is no picture of the scan, as it did whenever the API could not be reached.

## Test cases

483 in the files that change before, 329 after, from the runner's own results. The 154 that went tested the pages, what only they used, and that one answer
of the API. The rooms' published figures, which The Rite repeated, are held in `packages/types/src/__tests__/trades-hall-venue-truth.test.ts`.

## Checked

On GitHub's machines, with this change on 0e673c0af27, before a reading of it put one row of a test of the API right, and the heading and two comment lines
of another test:

- `scripts/check.sh`: lint, types and the tests related to the change: 6,438 cases of the web app, 1,369 of the API, 683 of the shared types and 8 of the
  scan tool passed; 637 were left out there: 631 need a database, 5 a built site, and one runs only when asked for.
- The types of all nine packages, the production build of the API, and the tests of the built site (90 cases).
- The addresses that the API answers, written out before and after: the one above is gone, all others are the same.
- The site built three times and compared, and the live pages opened in a browser, as told above.

The two tests ran by themselves afterwards: 5 cases and 1, all passed. The browser tests, the cases that need a database, and the check on a real graphics card
run on the pull request.

## Seen, and left

- Comments in nine browser tests name the old pages or their old addresses, most of them truthfully. Three are out of date: `public-config-flow` says that
  `/editor` shows the old landing page, and `twin-tour` and `twin-walk` follow a test that is gone. They wait for the next change to those tests.
- `frame-budget-pass.mjs` has a route "public-room" that measures the front page now.
- Unfinished work on another branch still edits five of the files that go (`RoomShowcasePage.tsx` and four parts of The Rite). Whoever lands second leaves
  those five edits out.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`. Going back is one plain revert.
