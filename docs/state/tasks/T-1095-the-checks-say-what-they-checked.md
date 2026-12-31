# T-1095: the checks and the releases say what they checked

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: days. Dependencies: T-1056 (the checks as they are now), T-722 and T-920. No migration. In the product one
  address changes, `/tour/`, and one package goes that nothing used.
- Source: the December 2026 review of the whole repository: what it still had open about the checks, the receipts and the releases
  themselves. Each finding was read again on the code of 25 December.

## What was wrong

- **A push was compared with the push before it.** That one's run may have been cancelled by this very push, or have failed. What it
  still owed on the graphics card, or to the survey tools' tests, was then never asked for again, and the branch was green.
- **The question "does this need the graphics card?" did not see everything.** Not the page that `/tour` opens, not the shared names and
  sizes of the tour's pictures, and a file that git could not read counted as harmless.
- **A graphics-card run could be for nothing.** A request could be larger than what can be published, or incomplete, or run out in the
  middle, and this showed only after the run.
- **A production receipt with pictures did not say which web build it had looked at.** They could be the release before. A wait typed
  `08` was refused, `020` was sixteen minutes, and a check that expected `000` passed while the site was down.
- **Recording pictures said "No baseline changed" of cases that had been skipped**, and could write to a release branch.
- **Two of the image's rules were held by nothing that ran**: its version of Node, and the command it starts with.
- **`pnpm start` in the API could not start it**, its README told people to generate a migration, which would have made the whole database
  again, and it carried a sign-in add-on that nothing imports.
- `/demo/` kept an old page for an hour after a release. `/tour/` opened the tour beside the address that `/tour` leads to. Twelve
  rules of the site's configuration could never act.
- The rest is smaller: nine jobs left the token in the checkout beside a pull request's own code; a failing browser case was tried
  three times, though the gate takes only the first; seven jobs of CI and five other workflows had a step that built the shared types again
  after the install; the nightly clean-up could run twice at once; the Deploy workflow said that Railway deploys after it.

## What changed

1. **The last green commit** (`.github/gpu/last-green.mjs`). The first job of a push's run finds the newest commit before it whose
   run was green, once, and hands it to all three jobs that ask what is new. The browser gate's own look does not trust it: it asks
   GitHub whether the commit comes before this one and was green. No answer, a refusal or no such commit asks for everything. A
   pull request is compared with its own base, as before.
2. **The scope** (`gpu-scope.mjs`) names the two files, and a file it cannot read asks for the card.
3. **The request** is measured before it is issued. The worker reads `READY.json`, refuses a folder that is not whole, and looks at the
   clock again after it has checked the source. The publisher reads GitHub's statuses once more right before its first success.
4. **The receipt** asks GitHub which build Vercel serves, before and after the pages are opened, names it, and fails when the commit is not in it.
   A later release that holds the commit counts, as it does for the API: one may go live while the receipt is at work.
   GitHub's list of deployments lacks a release now and then (two of the sixty before this change, both of 26 December), so one that
   it lacks is known by Vercel's own status on the commit. Where the two do not agree on a newer build, or neither knows it, the receipt
   says that it cannot tell. The job that chooses the commit of a daily receipt asks the same script.
   It cannot see that somebody has put an older build back by hand in Vercel: neither place shows it, and the receipt's own line
   says so. It can wait for a build. Its numbers are read as people write them.
5. **A recording** refuses a case that was skipped or compared no picture, says which, and commits nothing then.
6. **The image** is started in CI with its own command, without a database or a network, and has to say that it is alive. The test of its
   version of Node, of the one start command for the image, Railway and the package, and of its patches runs in CI.
7. **The site's configuration**: `/tour/` goes where `/tour` goes, `/demo/` is no longer kept, the twelve dead rules are gone, and a test
   finds the next one that can never act.
8. **Two older tools' Python tests** (the scanner's decoder, the furniture's lighting) run with the survey tools' own, when one of them
   changes. pip gets its versions from `.github/python-packages.txt`.
9. **Less of the same work**: the steps that built the shared types again after the install are gone (the Build job still builds them
   with everything else); one more try of a browser case in CI, for its trace.
10. **The words** of the Deploy workflow, of the documents on the clean-up's hour, and of the Dockerfile's and Railway's comments say
    what is so. Deploy's approval and every condition of it are the same to the letter.
11. **The daily pass over the live pages** counts from the first moment to a frame drawn after it was asked to end, so a page that
    stands still from beginning to end is seen, and it goes on watching while the page is scrolled. The longest frame has a limit of its
    own, 200 ms. Before, such a page counted as no slow frame at all.

No check asks less than it did, but for one case: a push that takes back a change made since the last green commit does not ask for the
card or the survey tests again for it, because what it changed is as that green run had it. A push is compared over at least as many
landings as before. A landing that changes the survey tools, or a file that their tests read, now always gets master's whole run
(`tested-before.mjs`), so that a landing after it cannot end green without them.

## Held by

- `.github/gpu/`: `last-green`, `gpu-scope`, `hosted-gate`, `publish-result` and `run_worker` tests.
- `.github/scripts/`: `push-base` (one choice, taken by all three jobs), `tokens` (what each job's token may do, and who keeps it),
  `image-start`, `python-tests`, `repeated-work`, `production-receipt`, `record-baselines`, `production-workflows`,
  `e2e-shard-weights`, `record-only-scope`. They read the workflows as they are written and run the steps' own scripts with
  stand-ins for GitHub, curl and Docker.
- `tools/deployment/docker-prerequisites.test.mjs`.
- In the web app `route-inventory`, `vercel-cache-headers`, `vercel-redirects`, `playwright-config` and `in-page-frames`; in the shared types `dependency-pins`.

## Not proven here

- The start of the real image: the pull request's own run shows it. The lockfile was changed by hand, by taking out four packages that
  nothing else asks for; a hosted machine has installed from it.
- The choice of the last green commit on a real push: the first landing after this one shows it. This one's own files ask for the
  graphics card whatever it is compared with.
- The receipt's look at Vercel's two answers on a hosted machine, and a recording that is refused: the next run of each, started by hand.
  The script itself was asked about the live site and named its build, and one of the two releases that the list lacks as part of it.

## Left

- The site has no Content-Security-Policy of its own on its pages. That needs a day on live pages.
- A listing's checksum in the browser gate's records cannot be made again, because it holds the time of the listing. The next one should
  hold the sorted names of the cases instead.
