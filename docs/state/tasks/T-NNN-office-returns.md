# T-NNN: an office comes back after a restart of the server

- Status: In review.
- Impact: 3. Effort: a day. Dependencies: none; the server's half stands alone.
- Source: counted with simulated offices behind one address, on the measuring branch.

## What went wrong

The API allows one network address 100 requests a minute for everybody it does not know yet, and it knows a signed-in
person by a sign-in token that it has accepted. A restart, which every release is, forgets them all. Every page of an
office then reads again in the same second, all on that one allowance, together with the live lines they open. From about
ten computers behind one address part of the reads were refused. Those pages stayed on old data until somebody pressed Try
again, and a colleague who signed in during that minute was refused too.

Nobody has been seen refused on the live site: in 90 days of sampled records, about 9,000 requests, no answer was a 429.
This is for a larger office, or a hall full of guests on the same wifi.

## What the server does now

- A read that checks its token before anything else draws, until that token is accepted, on an allowance of its own: 600 a
  minute for one address. Never one for each token.
- Ten refused tokens put the address back on its ordinary 100 for ten minutes. A token that nobody could judge (500, 503)
  is not a refused one.
- Writes, open routes, unknown paths and routes with a limit of their own are counted as before.
- The live lines have 600 a minute for one address, apart from the reads.
- A refusal says in its body how long to wait (`details.retryAfterSeconds`): a page on another origin cannot read the
  header.

## What the pages do now

- A Diary, a Day Board or an inbox that nobody looks at keeps in mind that something changed, and reads once when it is
  looked at. Before, every hidden page read at every change. Until that read is in, the Diary and the Day Board do not say
  Live, and the board says from when its day is.
- A dropped line comes back up to 1.5 seconds later than before on a page in view, and up to 10 seconds later on a hidden
  one, which does not wait once it is looked at. The line that rings the bell for a request from the floor always takes the
  short wait: it rings on a hidden page too.
- A read refused for coming too often is asked for once more by itself when the server allows it: the Diary's and the Day
  Board's calendar, the Diary's enquiries and the unread count. Until then the page says what it said before. Nobody is
  asked for once they have left the venue, the week or their account.

## Tests

`rate-limit-identity.test.ts`, `when-looked-at.test.ts`, `ask-again.test.tsx`, `useDiaryLive.test.tsx`,
`useCalendar.test.ts`, `DiaryBoardPage.test.tsx`, `DayBoardLive.test.tsx`, `requests-live.test.ts`,
`RequestsProvider.returning.test.tsx`, `NotificationCenter.test.tsx` and `DashboardLayout.test.tsx` count reads, lines,
refusals and rings. None measures a time.
