# T-1088: a review email that is still being written is not lost when the API restarts

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: hours. Dependencies: none. The API alone; no migration, nothing changes on a page.
- Source: the owner's request of 24 December 2026 to find what is broken. Found while T-1084 looked at what a review step does after
  its answer.

## What was wrong

- Every landing restarts the API, some days more than ten times. An API that stops waits up to five seconds for the work it still does
  after its answers, and then closes its database connections.
- When a layout is sent for review, approved, rejected or sent back, the person is answered at once and the emails follow. The text of
  each email is made first, and only then is the email written down and sent. The writing and sending was waited for. The making of
  the text was not: nothing knew of it.
- So a restart in that moment closed the connections under an email that did not exist yet. The review step stood, the venue or the
  client was never told, and no log line said so.
- It is the only place of its kind: every other email and notice that follows an answer is waited for since T-1057, and nothing else in
  the API's routes and services starts work that nobody keeps.

## What changed

`fireEmail` in `routes/configuration-reviews.ts` hands the whole of it, from the first word of the text to the handing on, to
`keptUntilClosed`, as the other work after an answer is. The wait keeps its limit of five seconds, and what the route answers, and when,
is the same.

One number in a test goes with it, because this change's own checks run that test: "the pool's two lines on a pool that goes quiet"
(`__tests__/helpers/connection-wait-cases.ts`) waited three seconds for a line that comes after three seconds, since T-1056 raised the
one and not the other. On a quick and quiet machine it gave up a few milliseconds early (run 51840871782). It now looks for up to thirty
seconds, as every other case of that file does. No other look in the API's suites is that short beside what it waits for.

## Held by

`configuration-review-email-failure-postgres.test.ts`, "a review email whose text is still being made is waited for before the API's
connections close": the layout is submitted and answered while its email's text is held back; the API's wait before it closes does not
end; the text is given, the wait ends, and the email has gone once, under its own key.

## Checked

Hosted run 51835896923, one machine with PostgreSQL 16:

- the two suites of the review loop, 29 of 29 cases;
- the new case five times more beside three processes that keep the machine busy, green each time: it waits for the thing itself and
  not for a time;
- the same suite with the old `fireEmail`: that one case is red ("nothing waits for the email, so a release would lose it"), the other
  four are green;
- `scripts/check.sh`: lint, types and 1,642 related tests of the API.

Not checked: a real restart on the live site. Nobody can hold back the making of an email there, and no real email is sent for a test.
