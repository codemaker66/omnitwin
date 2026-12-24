# T-1050: the server says what it did, keeps one Send as one enquiry, and names nobody in an error

- Status: In review
- In the pull request that adds this file. No database change: it uses the key that T-1024's migration (0120) gave enquiries.
- Impact: 4. Effort: one day. Dependencies: T-1024 (0120), on master.
- Source: points of the December 2026 review of the API, each read again on master `a29b3a20e3` before any change, taken by
  goal 23 ([T-924](T-924-the-house-behind-the-room.md)).

## What went wrong, and what changes

### For a guest and a supplier

- **An enquiry sent again after a lost answer was two enquiries.** The answer can be lost after the enquiry was kept. The
  form said that nobody could say whether it had arrived, the guest sent it again, and the venue had two enquiries, two notices
  and two emails for one guest. A Send now carries a key. The same words sent again without an answer carry the same key,
  and the API answers with the enquiry it already has. It counts once against the hourly limits, and the guest is still
  answered when the hour is full. The forms say so: "Send it again: unchanged, it goes once." The front page's form sends the
  key too; its words are T-1036's.
  - Other words are another enquiry, with a key of their own. So are the same words sent again after they arrived.
  - The key alone is never taken for the enquiry. When a known key comes with other words, or the team has changed the enquiry
    since, it is kept as an enquiry of its own: losing one is worse than keeping two.
  - A page that sends no key is served as before.
- **A supplier's reply sent again was two replies.** The same words from the same link within an hour, while nothing else
  has changed on the pass, are answered with the reply it already made, and nobody is told twice. Another name, another
  question, a change of mind, a pass issued anew or the next hour is a new reply. The page tells a reply that was refused ("Your
  reply did not reach the venue") from one that had no answer ("No answer came back, so the venue may or may not have your
  reply").

### For whoever runs the platform

- **One failure stopped every clean-up after it.** `POST /admin/cleanup` runs six passes, and each keeps a promise about
  what is kept and for how long. The first that failed stopped the rest, and the answer said only "500". Every pass now runs. When one
  could not, the answer is 500 `CLEANUP_INCOMPLETE`: it names the passes that could not run and says what the others did.
- **A pass that takes minutes was cut off after 30 seconds** without a word sent, while it went on working. The clean-up, its
  rehearsals, the pruning of old sheets, the hold reminders, the competitor page checks and the AI drafts lift that limit for
  their own request (`packages/api/src/middleware/long-request.ts`).
- **An error's own words could carry an email address or a telephone number** into the log, the error tracker and the list
  of failed jobs. One rule (`packages/api/src/observability/redact.ts`) now takes both out of every one of them. A
  person's name, or their own words, cannot be told from the rest of a text: an error must not be given them. A number that starts
  with neither + nor 0 stays, for it looks like a count.
- **The health checks could not say why the database did not answer.** `503 DB_UNREACHABLE` now names the kind of failure, in fixed
  words, with the driver's code: "it refused the sign-in (28P01)". Never the driver's own message. A record of migrations
  that cannot be read is `503 MIGRATIONS_UNREADABLE`, and is reported; it was a bare 500.
- **Asking the health checks often took the database's connections.** Anybody may ask them. Each of the two paths makes one check at a
  time, and whoever asks meanwhile gets its answer. This replaces a line of [T-889](T-889-health-checks-pool-full.md).
- **The settings had drifted from what the API reads.** The email to the duty admins built its link from a setting of its
  own that was named nowhere (`APP_URL`); it uses `FRONTEND_URL`, as every other email does. `CLERK_PUBLISHABLE_KEY` was
  checked and read by nothing. `EMAIL_REPLY_TO`, `ENQUIRY_FALLBACK_EMAIL` and `TWIN_PUBLIC_VENUE_SLUGS` are in the examples
  and the runbook. A test (`env-reads.test.ts`) holds the two lists together from here on. No new setting is needed, and none that
  the API starts with today stops it.

### Access

- **What a venue is connected to** (`GET /integrations`, `GET /embed-configs`) was listed to anybody with an account at the
  venue. It is listed to those who may change it: the venue's administrators, managers and staff. No page of the product asks
  for either list.
- **The public MCP's hourly budget** for a caller with no session was counted by address and user agent together. The
  caller writes the user agent, so a new one bought a new budget. It is counted by address alone.

## What is kept, and where

- The key stands in the enquiry's own row, once for each venue.
- The browser remembers a Send that had no answer until the tab is closed: its key and a digest of its words, never the
  words. Nothing else reads it, it is sent to nobody, and it goes when the answer comes.

## Left open

- Until the API's new version is live, some minutes after the site's, a Send's key is not read, and a second Send is a second
  enquiry as before.
- An enquiry that the hidden trap held back is still kept without a word to the guest, and its second Send is answered the same.
- The nightly job runs two passes more than `POST /admin/cleanup`: the raw usage events and the page-speed measurements.
- The supplier's page still receives where its brief came from and what changed since the earlier one, which it does not
  show. An open page refuses an answer without them, so they can go only after a release in which the page does without.
- Four settings are read and not checked at start-up: `CLERK_JWT_KEY`, `EMAIL_REPLY_TO`, `TWIN_PUBLIC_VENUE_SLUGS` and
  `LEGACY_PROPOSAL_SHARE_CODE_SUNSET` (T-1047).

## Tests

- On PostgreSQL: `public-enquiry-intake-postgres`, `public-enquiry-open-evening-postgres`,
  `supplier-response-notification-postgres` (two Sends at the same moment among them), `requests-postgres`,
  `health-readiness-postgres`, `db-client-connection-wait`, `db-client-refused-begin`, `dietary-retention-postgres`.
- `long-request`, `admin-dietary-retention`, `observability-redact`, `unreachable-reason`, `migration-readiness`, `health`,
  `env-reads`, `env`, `public-mcp-budget`, `public-mcp`, `role-vocabulary-routes`, `run-cleanup`.
- In the web app: `enquiry-send-key`, and the five pages that send an enquiry or a supplier's reply.
