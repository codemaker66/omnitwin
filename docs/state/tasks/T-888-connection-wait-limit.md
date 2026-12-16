# T-888: a request never waits for a database connection without end

- Status: built and checked on its branch, with passes after review (one budget for the whole request, limiting waiting and not working; work beside the request; the pool's two lines). One pull request with T-889, which stands on this task's limit and whose commits are interleaved with it.
- Impact: 4. Effort: 1.5 days. Dependencies: #632 (a refused BEGIN gives its connection back), merged.
- Source: named in #632 as left: the API's pool holds ten connections and, with all ten lent out, every other request waited with no limit.

## What a person gets

- Before: ten requests holding a connection for long (a lock, a stalled link, a slow report) made every other request wait without end. The API's own 30-second socket timeout then dropped the person's connection, the proxy answered with its own error, and the request still sat in the queue, to run later for nobody.
- Now: a request has a deadline for its waits in a full pool, 20 seconds after its body is in, and 10 seconds at most for any one wait. A request that cannot have its connections within it is answered 503, with the code `DB_POOL_FULL` (every connection in use) or `DB_UNREACHABLE` (a connection being made did not come), and the words "Venviewer is too busy to do this just now. Try again in a moment." However many times it waits (a signed-in save waits six times), it never waits in the queue past its deadline, so it is answered before its socket would be dropped: once the budget is spent, a wait that would queue behind a full pool is refused at once and never queued, and the connection that comes later for a refused wait goes straight back to the pool, unused. The deadline is a time, so working spends it as waiting does; but it is applied only to waits that would queue: a body slow to arrive (a weak link) spends none of it, and a handler that works a long while (a release that copies storage for minutes, the manual clean-up) is served past it whenever a connection is to be had, an idle one or room to make one.
- The planner shows its own words for any save that did not land ("Not saved", "The last save did not reach Venviewer.", "Your changes are kept on this device.", Try again), and keeps the work. Screens that print the API's words after their own (the Diary's calendar, a Day Board slot's "Couldn't record …:") print the sentence above.
- What a request does once what it is for is done (the enquiry's notice and e-mails, the Stripe, deposit, contract and supplier notices, a proposal's deal move and announcements, the AI usage record) waits for connections as unattended work does, a minute each: a busy minute delays it rather than dropping it, and the request waits for it only until its own budget runs out, then answers while it carries on, each piece after the request's earlier ones (a deal moves before its change is announced). A closing pool waits for such work, 5 seconds at most, before it ends. E-mails and pushes, which no request waits for, take the same minute. A delivered push whose record cannot be written is logged, never written down as failed, and one device's refused record never leaves the venue's other devices untold.
- One log line when requests begin to be refused (`db.connection_wait.refusing`, with how many connections are lent, being made, idle and queued) and one when they are answered again (`db.connection_wait.answering`, with how many were refused and for how long), once nobody has been refused for 10 seconds and the pool has answered since. A pool hovering at capacity writes one pair for a run of refusals, never a pair a refusal. Not a line, and not an error report, for each refused request.

## Decisions

- The limit stands outside the pool, around `connect` (`db/connection-wait.ts`), which one-shot queries use too. The pool's own `connectionTimeoutMillis` is not used: in the Neon driver's copy of the pool (0.10.4) a timeout during a handshake assigns `message` on a read-only WebSocket error event, an uncaught TypeError that ends the process, and it cannot tear down a stalled socket.
- One deadline for the request, carried with the request's own asynchronous work (Node's AsyncLocalStorage): set 20 s after its body is in (Fastify's preValidation hook: the socket's idle timer counts silence from the body's last byte), read by the pool's `connect` (`middleware/connection-budget.ts`). It is applied only to waits that would queue behind a full pool, so working time spends it too, but a request that works past it is still served whenever a connection is to be had (an idle one, or room to make one), a person's wait at most. Chosen over a database handle per request (every route would change), over a shorter limit per wait (still per wait: a request that waits more often still outlives its socket, and one honest slow wait is refused sooner), and over a deadline that follows the socket's own timeout as a route changes it (Node restarts that timer on every change, and the API cannot see when; the deadline from the body is never later than any route's real drop, as no route shortens its socket). Outside any request, once the request has been answered, and in work marked as nobody's wait, the pool's own limit applies; a wait whose request context is lost falls to that longer limit, never a shorter one.
- One limit for both waits, a place in a full pool and a connection being made, set above a waking database's time. A refused caller keeps its place in the pool's queue (a private field in two copies of the pool is not touched) until a connection comes for it, which then goes back at once.
- The save's lock check fails open on a database error; it now passes a refusal on. The remembered-allergy-note store's guard passes a refusal on as itself, out of drizzle's wrapping, so it is answered 503 rather than reported as a failed write.
- Scripts, the nightly clean-up, timers and tests get the factory's default, a minute: nobody waits at a screen and a refusal fails a job, but a connection that never comes now fails its step by name instead of leaving the process waiting.

## The numbers

| | Value | From |
|---|---|---|
| One wait of a person's request | 10 s | the slowest measured wake of the database, 2.83 s (about 3 s after the provider's maintenance restart), with a margin of three; about as long as a person keeps their attention on a page |
| A person's request: the deadline for its waits in a full pool | 20 s after the body's last byte | the API's 30 s socket idle timeout, which counts silence from that byte, less one whole wait, left for the work after its last connection and for the answer: the slowest whole request sampled took about half a second |
| A closing pool's wait for work beside requests | 5 s | the 25 s shutdown grace less the 20 s a request still in flight may spend waiting |
| Unattended: scripts, the clean-up, timers, e-mails, pushes, work beside a request | 60 s | no person waits; inside the 24-month pass's 150 s step budget and the job's 30 minutes |
| The episode's quiet time | 10 s | a person's wait: everyone waiting at the last refusal has had a connection by then |
| Pool size | 10 | the pools' default, now written |

- How long honest requests hold a connection: the API's sampled timings over 30 days show a request handler's 99th percentile at 126 ms and its longest at 257 ms; no database spans are recorded, so that is the ceiling of a hold. Few samples; ten connections held 10 s each is never ordinary traffic.

## After an episode: what to check

The pool's two lines say when refusals began and ended and how many there were. A refused request writes nothing more: it was answered 503 and its work never ran. Work beside a request is refused only after a whole minute without a connection; then each of these says what was lost:

- `email.audit_insert_failed`: an e-mail was not sent (the enquiry's acknowledgement or its team e-mails, among others).
- `enquiry.venue_name_failed`, `enquiry.notification_failed`, `enquiry.team_email_failed`: a stored enquiry's notice or e-mails (also reported to error monitoring).
- `deposit.notice_failed`, `contract.notice_failed`, `proposal.lifecycle_announcement_failed`, "The deal did not move with its proposal", "supplier response notification failed": a team's notice or a deal's stage.
- `ai_usage_record_failed`: an AI call's cost was not recorded. Its reservation still counts against the venue's allowance while it stands; once it lapses, the cost is missing from the ledger.
- `review.notice_failed`: a review move (submitted, approved, rejected, changes asked for) stands, but its emails, and for an approval the `approval.recorded` event, did not go.
- `enquiry.decision_email_failed`: an enquiry's decision stands, but the guest's email did not go.
- `event.change_note_failed`: an event phase's change stands, but its note in the event's change feed was not written.
- "Web vitals: a batch write failed or was given up on": a batch of field measurements was dropped.
- `push.trigger_failed`, `push.claim_failed`, `push.record_failed`: a push was not sent, a device was not told this time, or a delivered push's record was not written (its row stays pending).

## Checked

On a real PostgreSQL 16, in the lab's hosted runs on this branch:

- The client suite, with pg's pool and with the Neon driver, 15 cases each, all passing: ten connections held while one request and then a hundred are refused at the limit, none of their statements reaching the database, and the pool lending ten at once afterwards; a connection being made that never comes; the pool closing with requests queued; one request over a real socket waiting five times while a held connection is let go every 1.5 s, answered 503 inside its budget with nothing of it reaching the database afterwards; a request whose body takes longer than its whole budget to arrive, every connection held, served by one given back a second later; the pool's two lines on a quiet pool and on one hovering at capacity; and through the API's own app, a request refused 503 at 10 s with the words above while its BEGIN never reaches the database, and the two log lines.
- The unit cases (15), the route case, the remembered-note store's error cases (4), the push suite (8), and the refused-BEGIN and ended-session suites beside them.
- The model of every order on both pools and both builds of drizzle (4 tests), each scenario running out of orders before its limit.
- Each of this task's 23 rules taken out alone fails its own case: on pg's pool, the Neon driver, the unit cases, the push suite or the model.
- On the code before the change, 9 of the client suite's 15 cases fail on each driver, each because a request waited without end; the other six are the health checks the code before did not have, and the slow body, which asks only that nothing is refused.
- One request over a real socket while ten hold every connection: before the change the browser's socket was dropped at 30.0 s and the request reached the database afterwards; with it, 503 at 10.0 s with the words above, and nothing of it reached the database.
- The reader's own probes: five waits in one request answered at 4.0 s (scaled: 2 s a wait, 6 s socket) with nothing after the answer, where the code before dropped the socket at 6.0 s and its fifth statement ran at 7.4 s; a quiet pool wrote both lines; a body slow to arrive and a long handler with an idle connection were each served 200.
- The API's typecheck and lint, the API tests that walk the source, the target guards and required-suites list, the tooling tests, the whole API suite (6,478 passed, 1,051 skipped, 9 to do) and the gate on the required PostgreSQL suites all passed.
- Added after review, for the next run: through the routes as the API registers them, on the migrated platform database, an approval and an enquiry's decision made while every connection is in use are answered 200 by their deadline, with their emails sent once connections come back; a prepared decision with no connection to be had answers 503, not a failed change; and a reading of every route that sends a notice after its write, which names any notice no longer run beside the request.

## Open

- A connection that stalls after it is lent (a query that never answers) still holds that request and its connection: there is no statement timeout. The limit answers everyone else.
- A long route past its budget (a release that has copied its storage for minutes) is refused at once if the pool is full at that moment, though its own socket would allow a wait. Following the socket's own timeout would let it wait; it is not built.
- A wait that would not queue when asked can still find the idle connection taken by the time the pool hands it out; it then waits in the queue, a person's wait at most, perhaps past the deadline.
- A wait that would not queue gets a person's 10 s even after the deadline, so a connection being made just past the deadline to a slow database can arrive after the socket has dropped, and the request then writes for nobody. Narrow: the request must already have spent about 20 s, find room in the pool, and the handshake must then take most of 10 s.
- A connection being made that never comes keeps its slot in the Neon driver until the operating system gives up on the socket; requests are answered meanwhile.
- A route that writes in one call and reads in another can be refused between them, and answer 503 after a write: as with any database error between two calls today. The planner's save is one transaction with nothing after it.
- A live socket's sign-in and commands run outside any request: they take the pool's own minute, and a sign-in that cannot have a connection is answered as a refused sign-in; the Diary's live channel reconnects with its back-off and shows nothing.
- The sentence for a refused request also stands for `DB_UNREACHABLE`, a database that cannot be reached, which is not "too busy": its wording is the owner's call.
