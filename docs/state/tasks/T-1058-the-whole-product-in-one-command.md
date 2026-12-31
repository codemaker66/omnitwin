# T-1058: the whole product in one command, and a weekly look at CI

- Status: in review, in the pull request that adds this file. T-1058 has a second part, dead code and download size, with a
  record of its own.
- Impact: 4. Effort: half a day. Dependencies: none. No product code. T-1056 adds to two of these skills what it changes in CI.
- Source: the owner, 24 December 2026, who asked for a skill with which an agent can check its own work, and for CI to be tuned every week.

## What was missing

The verify skill told how to run each layer by itself: the browser cases answer with a made-up API, and the API's suites have
no page. Nothing showed whether the two agree, short of starting three servers by hand. The journeys' stack could do it, but
only CI and people who knew its README used it.

## What there is now

- **`verify`**, the entrance: which way of checking fits which change, and `whole-app.sh`. One command starts the web app, the
  real API and a throwaway PostgreSQL with a made-up venue, does an office job in a browser, and clears up after itself. With
  `--hold` it stays up, and `look.mjs` opens any page as any of the made-up staff on a computer and on a phone, saves both
  pictures and says every error, refused request and sideways scroll.
- **`verify-page`** and **`verify-route`**, beside the code they are for, so that they are at hand when that code is open.
- **`ci-health`**: the week's numbers from GitHub's own record with one command, and what to mend first.

It can reach no real database: the stack accepts one address on the same machine, reads no settings file, and signs people in
by the journeys' own stand-in.

## What was tried

- On a hosted Ubuntu machine, from a fresh clone (run 51607788430): the five journeys passed in 56 seconds, start and clearing up
  included, with no container or server left behind. With `--hold`, four pages as three of the made-up people, on both sizes.
- Again on the evening's master (run 51676733196): the app stood after 27 seconds, and six looks at five pages, one of them a walk
  from the desk to the Diary, took 6 to 12 seconds each with nothing wrong. An earlier try had called the Diary broken because
  the looks had used up the 100 requests a minute that the app takes from one person, so the tool now waits and looks again.
- On a Windows PC, with PostgreSQL installed and Docker off: the database and its data came up, but the API had not
  answered after six minutes on a disk and a processor that were both full, and the run stopped there. The limits are longer now.
- `ci-health` against 380 attempts of seven days: a change waited 18.8 minutes in the middle case and 31.0 in the slowest tenth.

## What it does not do

The real sign-in, the graphics card's speed, the production build and the live site are still checked where they were.
