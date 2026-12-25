# T-1050: the server says what it did, keeps one Send as one enquiry, and takes addresses out of an error's words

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
  answered when the hour is full. The forms say so: "Send it again: unchanged, it goes once."
  - Other words are another enquiry, with a key of their own. So are the same words sent again after they arrived.
  - The key alone is never taken for the enquiry. When a known key comes with other words, or the enquiry's date, occasion,
    guest count or message has been changed since, it is kept as an enquiry of its own: losing one is worse than keeping two.
    One that has only been moved on, declined or archived is still the same one, and the guest is answered with it.
  - A page that sends no key is served as before.
  - The front page's form, the pricing page's and the access card's waited for an answer without end. They now stop after 35
    seconds, past the 30 the API gives a request, and say that nobody can tell whether it arrived
    (`packages/web/src/api/enquiry-limit-words.ts`, `ENQUIRY_ANSWER_LIMIT_MS`). The planner's and the walkthrough's forms did
    so already.
- **A supplier's reply sent again was two replies.** The same words from the same link within an hour, while nothing else
  has changed on the pass, are answered with the reply it already made, and nobody is told twice. If the notice to the venue
  could not be written the first time, it is written then. Another name, another
  question, a change of mind, a new link or the next hour is a new reply. The page tells a reply that was refused ("Your
  reply did not reach the venue") from one that had no answer ("No answer came back, so the venue may or may not have your
  reply").

### For whoever runs the platform

- **One failure stopped every clean-up after it.** `POST /admin/cleanup` runs six passes, and each keeps a promise about what
  is kept and for how long. The first that failed stopped the rest, and the answer said only "500". Every pass now runs. When
  one could not, the answer is 500 `CLEANUP_INCOMPLETE`: it names the passes that could not run and says what the others did.
- **A pass that takes minutes was cut off after 30 seconds** without a word sent, while it went on working. The clean-up, its
  rehearsals, the pruning of old sheets, the hold reminders, the competitor page checks (the platform's,
  and "Check the pages now" on a venue's Pricing desk) and the AI drafts lift that limit for their own request
  (`packages/api/src/middleware/long-request.ts`).
- **An error's own words reach the log, the error tracker and the list of failed jobs without an email address, and without
  a telephone number in the usual shape.** One rule takes both out wherever the API's own code writes an error down there
  (`packages/api/src/observability/redact.ts`). A person's name, or their own words, cannot be told from the rest of a text:
  an error must not be given them. What stands in the same link goes with it, in
  front of the address and behind it: a token stands there.
  - A telephone number is known by its shape: from a + or a 0, ten to fifteen digits, with at most two spaces, brackets or
    dashes between two of them, also as a web address writes them. One written otherwise stays: 0141.552.2418, 030/12345678,
    0141 - 552 - 2418 and 0800 1111. So does one with a letter, a dash or an underscore right before or right after it
    (T0141 552 2418, 0141 552 2418x4), and one that starts with neither + nor 0, for it looks like a count.
  - Three things do not go through the rule: a crash, which Node or the error tracker prints whole; the framework's own lines,
    which may hold an error's raw words, and two of which quote the request's address with its query (an answer sent twice,
    and a socket asked for at a path that has none); and the warning that a new plan's addresses could not be kept
    (`routes/public-configs.ts`), whose query holds the plan's id and short code alone.
- **The health checks could not say why the database did not answer.** `503 DB_UNREACHABLE` now names the kind of failure, in fixed
  words, with the driver's code: "it refused the sign-in (28P01)". Never the driver's own message. A record of migrations
  that cannot be read is `503 MIGRATIONS_UNREADABLE`, and is reported; it was a bare 500.
- **Asking the health checks often took the database's connections.** Anybody may ask them. Each of the two paths makes one
  check at a time, and whoever asks meanwhile gets its answer. This replaces a line of
  [T-889](T-889-health-checks-pool-full.md).
- **The settings had drifted from what the API reads.** `CLERK_PUBLISHABLE_KEY` was checked and read by nothing. Three that
  were missing, `EMAIL_REPLY_TO`, `ENQUIRY_FALLBACK_EMAIL` and `TWIN_PUBLIC_VENUE_SLUGS`, are in the example files. The test
  that holds what the API reads against what it checks at start-up (`env-reads.test.ts`, from
  [T-1047](T-1047-desks-that-say-what-the-records-say.md), which also put the duty email's link right) now sees a setting that
  is read through a constant, and refuses one that nothing reads. No new setting is needed, and none that the API starts with
  today stops it.

### Access

- **What a venue is connected to** (`GET /integrations`, `GET /embed-configs`) is listed to those who may change it: the
  venue's administrators, managers and staff. No page of the product asks for either list.
- **The public MCP's hourly budget** for a caller with no session is counted by address alone, whatever the caller says of
  itself.

## What is kept, and where

- The key stands in the enquiry's own row, once for each venue.
- The browser remembers a Send that had no answer until the tab is closed: its key and a digest of its words, never the
  words. Nothing else reads it. Only the key leaves the browser, with the Send itself, and only to the API. Both go when the
  API says that it has the enquiry, or refuses a Send that no unanswered one came before.

## Left open

- Until the API's new version is live, some minutes after the site's, a Send's key is not read: a second Send is a second
  enquiry as before, and a supplier's second reply a second reply.
- An enquiry that the hidden trap held back is still kept without a word to the guest, and its second Send is answered the same.
- The nightly job runs two passes more than `POST /admin/cleanup`: the raw usage events and the page-speed measurements.
- Two fields of the supplier page's answer are used by no page. A page that is already open refuses an answer without them,
  so they can go only after a release in which the page does without.
- No check holds the examples or the runbook to the code, and they are not whole: 23 settings that the API reads stand in
  none of them, the AI assistant's, the phone notices' and the job list's among them.
- Three settings are read and not checked at start-up: `ENQUIRY_FUNNEL_BROWSER_SIGNALS` and `WEB_VITALS_COLLECTION`, off on
  anything but "on"; and `PEOPLE_RETENTION_STARTS_ON`, the first day on which people are erased after 24 months. Unset, or no
  real date, that pass erases nobody.

## Tests

- On PostgreSQL: `public-enquiry-intake-postgres`, `public-enquiry-open-evening-postgres`,
  `supplier-response-notification-postgres` (two Sends at the same moment among them), `supplier-pass-scope-postgres`,
  `health-readiness-postgres`, `db-client-connection-wait`, `db-client-refused-begin`, `dietary-retention-postgres`.
- `long-request`, `admin-dietary-retention`, `observability-redact`, `unreachable-reason`, `migration-readiness`, `health`,
  `env-reads`, `env`, `public-mcp-budget`, `public-mcp`, `role-vocabulary-routes`, `run-cleanup`, `ai-usage`, `clerk-email`,
  `db-client-local`.
- In the web app: `enquiry-send-key`, `enquiry-limit-words`, and the six pages that send an enquiry or a supplier's reply.
- Two stored browser pictures are drawn anew by the workflow that draws them on its own runner
  (`operational-state-visual-performance`):
  - the supplier's page when no answer came back, for its new sentence and what stands below it;
  - the internal room registry, which says "internal ready" for the Reception Room since
    [T-1067](T-1067-small-pages-say-what-is-so.md).
