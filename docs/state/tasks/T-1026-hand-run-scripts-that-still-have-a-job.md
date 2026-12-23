# T-1026: the hand-run scripts that still have a job do it safely, and the rest have gone

- Status: In review
- In the pull request that adds this file. API scripts, two workflows, the local database helpers and their notes. No
  database change, and no change to a page. One answer of the API changes: the hold-reminder pass counts a reminder an
  earlier pass had settled (sent, or begun and not finished) apart from its own, and refuses a field it does not know.
- Impact: 2. Effort: one day. Dependencies: none. Part of T-924 (goal 23).
- Source: the December 2026 review of the whole repository. Each finding was read again on the code of 23 December.

## Gone, because the job is done

- Twelve one-off scripts (migrations 0009, 0010 and 0012 to 0018, the backfill of the layouts' addresses, the Diary rollout
  and the June check of 0024), and the two workflows that ran two of them. The deployment applies migrations, and nobody
  applies one by hand.
- The nine scripts (three of them registration commands) of the Reception Room runtime-control work that T-453 closed, and
  the retired command that only printed that it was retired.
- The customer list seed (invitations bring staff in now), the hold-reminder script that skipped the API's check that email
  can be sent, the verifier that stopped at migration 0057, one dated inventory seed, and the database bridge no client needs.

Git history at `da3cb9d89` holds them all. The three admin routes the June commands called stay, with their own tests.

## Repaired

- **The stock import** never writes its plan over the intake, by any name or link; takes a number for a count only when the
  intake says it is one; refuses an item counted twice, a storage place or a reason the stock service would refuse, before
  the first write; and reads the account it records as again before every item. When it stops, it says that the item under
  way may have been recorded all the same, unless that item was refused.
- **The tile publisher** refuses an option it does not know or one without its value (a lost `--package` published every
  tile); sends only the files a package's manifest names, and none while one is missing or different; never writes over what
  is published; and takes only a 404 for "not there".
- **The bucket's rules script** will not take away the method that browser uploads need unless told to, and never takes a
  policy it could not read for no policy. Once it has sent the new one it never says that nothing was set, unless the bucket
  refused it.
- **The first administrator script** asks for its secret and does not show it, or reads it from a pipe. It is no longer taken
  on the command line, where the shell keeps it.
- **The two evaluations of the AI's work** claim a results folder of their own before anything is spent, keep each answer as
  it comes, and never write over an earlier run (the event brief one when it is given `--out`; without it nothing is kept).
  The proposal one cleans the name and the occasion as the product does, and uses the model the code recommends, as the
  other one does; what the live API runs is whatever `AI_ASSISTANT_MODEL` says.
- **The hold-reminder and page-check workflows** no longer say that nothing was sent, or read, when the connection was lost,
  and their figures add up. The first says that email is off only when the API gives that as its reason. A page-check that failed is not tried again at once, which could end green with no pages read.
- **The room-floor reverse** checks the forward file's checksum in the ledger, not only its time.
- The two Reception checks see all four safety triggers they look for, one of which the old question could never find: `--apply`,
  which was refused on every database, can go through now where all four are there. They print the whole report when a check
  fails, and say when they ran. The site check takes a 503 only with the API's own code. The sky figures' script refuses half a site or a misspelt
  option. The local crowded-day seed takes a date given alone. The test sign-in helpers stop when an address could not be
  marked verified, and grade an email claim as the API does. A script started through a linked folder still runs.
- The local database listens on this machine only.

## Not in this change

- The deployment's own gate (`migrate-before-deploy.ts`, `verify-migration-tail-readiness.ts`): a separate, careful change.
- The three gates that run the database suites each carry their own copy of the same checks.
- The rented-machine scripts in `infra/runpod/`.
- The API image still builds the foundry command-line package, which one hand-run Reception script uses.
