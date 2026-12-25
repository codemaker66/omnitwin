# T-1077: an office comes back after a restart of the server

- Status: In review.
- Impact: 3. Effort: a day. Dependencies: lands after T-1072 (see below).
- Source: counted with simulated offices behind one address, on the measuring branch.

## What went wrong

The API allows one network address 100 requests a minute for everybody it does not know yet, and it knows a signed-in
person by a sign-in token that it has accepted. A restart, which every release is, forgets them all. Every page of an
office then reads again in the same second, all on that one allowance, together with the live lines they open. From
about ten computers behind one address part of the reads were refused. Those pages stayed on old data until somebody
pressed Try again, and a colleague who signed in during that minute was refused too.

Nobody has been seen refused on the live site: in 90 days of sampled records, about 9,000 requests, no answer was a
429. This is for a larger office, or a hall full of guests on the same wifi.

## What the server does now

- A read that checks its token before anything else draws, until that token is accepted, on a second allowance of its
  address: 600 a minute.
- Ten refused tokens put the address back on its ordinary 100 for ten minutes.
- Writes, open routes, unknown paths and routes with a limit of their own are counted as before. No refusal changes by
  a letter.
- The live lines have 600 a minute for one address, apart from the reads. Before, they drew on the same 100.

**Why a made-up token still mints nothing.** The limiter has known people by accepted tokens since T-963, and says why
a token nobody has checked yet is counted on its address: a forger could otherwise write a new one for each request
and never meet a limit. That rule stands. All unchecked tokens of one address share the one second allowance, whatever
is written in them. The most an address gains on reads: tokens judged in a minute go from 100 to 700 if all of them
are sent before the first is judged, and to 110 if they are sent one after another. In the ten minutes after that it
is 100 a minute, as before. `rate-limit-identity.test.ts` holds both numbers. On top of that a live line may bring a
token of its own, so the 600 lines are the most that are judged there.

**Why it lands after T-1072.** On master a sign-in provider that cannot be reached is answered 401 or 403, as if the
token were bad. Ten such answers would put an office back on its 100 just when it returns. T-1072 answers 503 then,
and only 401 and 403 are counted here. T-1072 also has all who wait share one question to the provider.

## What the pages do now

- A Diary, a Day Board or an inbox that nobody looks at keeps in mind that something changed, and reads once when it
  is looked at. Before, every hidden page read at every change. Until that read is in, the Diary and the Day Board do
  not say Live, and the board says from when its day is.
- Each try of a dropped line waits up to 1.5 seconds longer than before on a page in view, and up to 10 seconds longer
  on a hidden one, which does not wait once it is looked at. The line that rings the bell for a request from the floor
  always takes the short wait: it rings on a hidden page too.
- A read refused for coming too often is asked for once more by itself when the server's minute is over: the Diary's
  and the Day Board's calendar, the Diary's enquiries and the unread count. Until then the page says what it said
  before. Nobody is asked for once they have left the venue, the week or their account.

## Tests

`rate-limit-identity.test.ts`, `when-looked-at.test.ts`, `ask-again.test.tsx`, `useDiaryLive.test.tsx`,
`useCalendar.test.ts`, `DiaryBoardPage.test.tsx`, `DayBoardLive.test.tsx`, `requests-live.test.ts`,
`RequestsProvider.returning.test.tsx`, `NotificationCenter.test.tsx` and `DashboardLayout.test.tsx` count reads,
lines, refusals and rings. None measures a time. `rate-limit-identity.test.ts` also names every route that sets a
limit of its own, and holds each to it.
