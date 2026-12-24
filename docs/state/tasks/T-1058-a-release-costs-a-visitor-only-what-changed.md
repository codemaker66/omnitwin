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
  release's commit into every script, so every release gave all 135 of them new names and a returning visitor downloaded the
  whole app again. The page names the release now (`<meta name="venviewer-release">`) and no script does. Error reports still
  carry it, read from the page.
- What the first script shares with the pages has a file of its own (`app-shared`), and so has the schema library (`zod`).
  Before, every page imported the first script, which names every page's file: one changed word on one desk renamed them all.
- The performance profiler comes only with `?profiler=1`, or in development.
- The dashboard no longer brings the asset registry for one list of four words (`runtime-package-status.ts`).

**What is gone.**

- API: the older check beside the gate over a layout that may no longer be changed, the seeds of managed email templates,
  and thirteen functions nothing calls.
- 22 pictures and browser logs left in the repository's root, and the first set of setup pictures, replaced in November.

**What the notes say.** The runbook, the production playbook, the READMEs, the release checklist, the deploy flow and the
settings templates were checked against the code and the live site. The runbook had left out one of the three sign-in events
the server needs: without `user.deleted`, someone removed at the sign-in service keeps their role here.
`settings-templates.test.ts` starts the API's settings from its production template, so the template cannot fall behind again.

## Checked

(to be filled from the runs)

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
