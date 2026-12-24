# T-1058: a release costs a returning visitor only what changed, and what nobody uses is gone

- Status: In progress
- In the pull request that adds this file. The web app's build, the API's unused code, the notes. No database change.
- Impact: 3. Effort: one day. Dependencies: none.
- Source: The owner asked on 24 December for the whole project to be read for what is broken, inconsistent, slow or no longer
  needed. This part is what is no longer needed, the size of what a page sends, and notes that say what is no longer so.
  T-1007 had taken out what the web app itself does not use; this does not repeat it.

## What has changed

**What a page sends.**

- A script is kept by a browser for a year, under a name made from its contents. The error reporter's build step wrote the
  release's commit into every script, so every release gave all of them new names and a returning visitor downloaded the
  whole app again. The page names the release now (`<meta name="venviewer-release">`) and no script does. Error reports still
  carry it, read from the page.
- Vercel hands each build its commit, message, author and address under the app's own prefix, and the sign-in library takes
  the settings whole, so its file, the planner's and the dashboard's still changed every time. Those settings go into no
  script now (`settingsThatNameARelease`).
- What the first script shares with the pages has a file of its own (`app-shared`), and so has the schema library (`zod`).
  Before, every page imported the first script, which names every page's file: one changed word on one desk renamed them all.
- The performance profiler comes only with `?profiler=1`, or in development.
- The dashboard no longer brings the asset registry for one list of four words (`runtime-package-status.ts`).

**What is gone.**

- API: the older check beside the gate over a layout that may no longer be changed, the seeds of managed email templates,
  and thirteen functions nothing calls.
- 22 pictures and browser logs left in the repository's root, the first set of setup pictures (replaced in November) and
  two older sets of furniture pictures (replaced in October).

**What the notes say.** The runbook, the production playbook, the READMEs, the release checklist, the deploy flow and the
settings templates were checked against the code and the live site. The runbook had left out one of the three sign-in events
the server needs: without `user.deleted`, someone removed at the sign-in service keeps their role here.
`settings-templates.test.ts` starts the API's settings from its production template, so the template cannot fall behind again.

## Checked

Compressed as the live host sends it, on a real build with Vercel's settings imitated. The first three pages were visited
by Chromium with its cache kept, and the server counted what it sent; the last two are worked out from the built files.

| Page | Back after a release that changed no web code | After one that changed one desk | First visit |
|---|---|---|---|
| Front page | 163 KiB, now 0 | 163, now 11 KiB | 180, now 174 KiB |
| Planner | 1,322 KiB, now 0 | 1,322, now 11 KiB | 1,366, now 1,364 KiB |
| Sign-in | 178 KiB, now 0 | 178, now 11 KiB | 189, now 183 KiB |
| Staff dashboard | 502 KiB, now 0 | 502, now 205 KiB | 544, now 527 KiB |
| Hallkeeper's sheet | 206 KiB, now 0 | 206, now 11 KiB | 223, now 216 KiB |

- 93 of the 220 releases between 10 and 24 December changed no web or shared code.
- `shared-chunk.test.ts` builds a small site twice with the real bundler and the real reporter and compares the files' names;
  `hud-chunk-isolation.test.ts` checks the site CI built. Seven old faults were put back, one at a time, and each turned its
  test red.
- The front page, the planner and the sign-in page look the same as before, on a phone and a desktop. The signed-in pages
  open from a built site (12 browser cases).
@@CHECK@@
- Not checked: the live site, a real upload of source maps, a real sign-in, a real phone. After the release: the page names
  its commit, an error report carries it, and a second release leaves the names of the unchanged files as they were.

## Not in this change

- The dashboard still sends all its desks at once. Splitting them is the largest saving left there; it needs every desk
  looked at, because the desks' styles lean on the order in which they load.
- Two furniture experiments that only a development build can open are still sent with the planner: a parked draft uses them.
- No switch was removed. The one that is settled, the end date of the older proposal links (18 October), stands in a file
  that another task is changing.
- About 14,400 lines of shared contracts and the whole provider lane of the reconstruction foundry are reached only by their
  own tests. They read as plans, so they wait for the owner.
- Unused packages stay in `package.json` until somebody can run an install: `@clerk/fastify` in the API, and `@eslint/js` and
  `typescript-eslint` in the API and the shared types.
