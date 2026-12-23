# T-1032: Vercel builds no lab branches

- Status: built on its branch, pull request #768. One setting, one test and one entry in the package scope check's list. No migration. Not merged.
- Impact: 2. Effort: under a day. Dependencies: none.
- Source: Blake, 23 December 2026: stop Vercel building the test branches. The live site and normal previews carry on.

## What was wrong

Vercel built a preview for every branch pushed. The lab branches (`claude/*-checks-lab*`, `claude/*-instrument-lab*`) measure on GitHub's
runners and are never merged, and none reads its preview. They were 67 of the last 100 builds looked at on 23 December.

## What changed

- `packages/web/vercel.json` turns those two patterns off under `git.deploymentEnabled`. Vercel builds a branch that no pattern names, so
  `master` and every other branch build as before.
- `.github/scripts/package-scope.known-reads.json` lists the setting's line: the check refuses an unlisted line in `packages/web` that names
  git, and this one starts no program.

## To know

- Vercel reads the setting from the branch's own commit. A lab branch cut from older work keeps building until it includes this change.
- Give a lab branch a commit of its own. One commit was pushed to a lab-named branch first and to an ordinary branch seconds later, and the
  ordinary branch got no build. Seen once; the cause is not proven.
- A new kind of lab needs a name that one of the two patterns matches, or a pattern of its own.

## Held by

- `packages/web/src/__tests__/vercel-lab-branches.test.ts`: which branch names build and which do not, `master` among them.

## Checked

- 23 December: the workflows of all 265 lab branches on the remote were searched. The only reader of Vercel in them is the production
  receipt, which looks up production deployments. Matched against every branch on the remote, the patterns stopped those 265 and no other.
- 23 December, live, with a commit of its own on each of two trial branches carrying the setting: the ordinary branch started building
  within seconds, and the lab-named branch got no deployment in the two minutes it was up. Both trial branches are deleted.
- `package-scope.test.mjs`: 27 of 27. An independent reader refused the first commit, 7e549cc46, for the missing entry, and passed
  5fa204a13 with it, leaving the release lead's full review to come.
