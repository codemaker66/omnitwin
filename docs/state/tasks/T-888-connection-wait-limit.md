# T-888: a request never waits for a database connection without end

- Status: built on its branch; the lab's run and review follow. Then a pull request of its own, before T-889's.
- Impact: 4. Effort: 1 day. Dependencies: #632 (a refused BEGIN gives its connection back), merged.
- Source: named in #632 as left: the API's pool holds ten connections and, with all ten lent out, every other request waited with no limit.

## What a person gets

- Before: ten requests holding a connection for long (a lock, a stalled link, a slow report) made every other request wait without end. The API's own 30-second socket timeout then dropped the person's connection, the proxy answered with its own error, and the request still sat in the queue, to run later for nobody.
- Now: a request that cannot have a connection within 10 seconds is answered 503 at once, with the code `DB_POOL_FULL` (every connection in use) or `DB_UNREACHABLE` (a connection being made did not come), and the words "Venviewer is too busy to do this just now. Try again in a moment." Its statement never runs: the connection that comes for it later goes straight back to the pool, unused.
- The planner shows its own words for any save that did not land ("Not saved", "The last save did not reach Venviewer.", "Your changes are kept on this device.", Try again), and keeps the work. Screens that print the API's words after their own (the Diary's calendar, a Day Board slot's "Couldn't record …:") print the sentence above.
- One log line when requests begin to be refused (`db.connection_wait.refusing`, with how many connections are lent, being made, idle and queued) and one when they are answered again (`db.connection_wait.answering`, with how many were refused and for how long). Not a line, and not an error report, for each refused request.

## Decisions

- The limit stands outside the pool, around `connect` (`db/connection-wait.ts`), which one-shot queries use too. The pool's own `connectionTimeoutMillis` is not used: in the Neon driver's copy of the pool (0.10.4) a timeout during a handshake assigns `message` on a read-only WebSocket error event, an uncaught TypeError that ends the process, and it cannot tear down a stalled socket.
- One limit for both waits, a place in a full pool and a connection being made, set above a waking database's time. A refused caller keeps its place in the pool's queue (a private field in two copies of the pool is not touched) until a connection comes for it, which then goes back at once.
- The save's lock check fails open on a database error; it now passes a refusal on, so a save waits once, not twice.
- Scripts, the nightly clean-up and tests get the factory's default, a minute: nobody waits at a screen and a refusal fails a job, but a connection that never comes now fails its step by name instead of leaving the process waiting.

## The numbers

| | Value | From |
|---|---|---|
| A person's request | 10 s | the slowest measured wake of the database, 2.83 s (about 3 s after the provider's maintenance restart), with a margin of three; a third of the API's own 30 s socket timeout, so a request that waits twice still answers first; about as long as a person keeps their attention on a page |
| Scripts and the clean-up | 60 s | no person waits; inside the 24-month pass's 150 s step budget and the job's 30 minutes |
| Pool size | 10 | the pools' default, now written |

- How long honest requests hold a connection: the API's sampled timings over 30 days (one request in ten) show a request handler's 99th percentile at 126 ms and its longest at 257 ms; no database spans are recorded, so that is the ceiling of a hold. Few samples, little staff traffic; ten connections held 10 s each is never ordinary traffic.

## Checked

- To come from the lab: the client suites with pg's pool and the Neon driver on a real PostgreSQL, the route case, the model of every order on both pools and both builds, the planted faults, and the suites on the code before the change.

## Open

- A connection that stalls after it is lent (a query that never answers) still holds that request and its connection: there is no statement timeout. The limit answers everyone else.
- A connection being made that never comes keeps its slot in the Neon driver until the operating system gives up on the socket; requests are answered meanwhile.
- A route that writes in one call and reads in another can be refused between them, and answer 503 after a write: as with any database error between two calls today. The planner's save is one transaction with nothing after it.
- A live socket's sign-in that cannot have a connection is answered as a refused sign-in; the Diary's live channel reconnects with its back-off and shows nothing.
