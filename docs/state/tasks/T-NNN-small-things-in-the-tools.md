# T-NNN: small things in the tools

- Status: In progress.
- Impact: 2. Effort: small. Dependencies: none. No migration and no setting.
- Source: findings of the reviews of 2026.

## What changes

1. **One room's scan can be renewed by itself.** `lcc2 stage --room <slug>` wrote a list with that room alone, so the other rooms of the walk were gone from it; a room that could
   not be staged dropped out too, and a mistyped name left an empty list. The rooms that were staged go into the list now, each in its old place, and every other stays as
   it was. A tile of the same bytes keeps the history that the list had of it. A list that cannot be read whole, a mistyped name and a run that staged nothing leave the file alone and say so.
2. **The release check of the review pages finds a secret by its shape.** It only compared with the values that the machine holds, and in CI it holds none, so it could find
   nothing there. Both checks read with one helper now, which also knows the address of a database with its password, a token for signing in and a setting of the review
   server. It says where and what kind, never the thing itself.
3. **Two picture scripts of the planner** gave the pretend room an outline that the site's own check turns away (`z` where the contract says `y`), so the room never arrived.
4. **`/demo/` is a page and not a picture.** The rule that lets pictures be kept for an hour also took the bare address of their folders, `/demo/` among them, which the app
   answers: after a release such a page could name files that are gone.

## When it goes wrong

- The scan tool reads the list before it copies anything, and writes it last. A stop in between leaves the old list; the staging folder may then hold a part of the new scan, so run it again before looking at the rooms from there.
- A published page whose words happen to look like a secret stops the release check with the file's name: reword the page.

## Checks

- The tool's own tests, the real command among them: one room staged, one that cannot be, a name that does not exist, a list that cannot be read. The real list of eight rooms, read and
  written back, keeps every line of its rooms.
- `scripts/public-words.test.mjs` and `scripts/pretend-rooms.test.mjs`, which the web tests start with; `vercel-cache-headers.test.ts` with the folders' bare addresses.
- Both picture scripts, before and after, on a development server without the API. The run-of-show one opens the planner with its room now and stops further on, because the
  planner does not take the day's schedule that the script makes up; the other needs the API and stops without it, as before. Neither runs by itself anywhere, and neither is finished here.

## Going back

A plain revert. Nothing is stored in another way.
