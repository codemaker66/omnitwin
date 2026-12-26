# T-1077: an office comes back after a restart of the server

- Status: In review.
- Impact: 3. Effort: a day. Dependencies: lands after T-1072, whose held keys and team list it reads.
- Source: counted with simulated offices behind one address, on the measuring branch.

## What went wrong

The API allows one network address 100 requests a minute for everybody it does not know yet, and it knows a signed-in
person by a sign-in token that it has accepted. A restart, which every release is, forgets them all. Every page of an
office then reads again in the same second, all on that one allowance, together with the live lines they open. From
about ten computers behind one address part of the reads were refused. Those pages stayed on old data until somebody
pressed Try again, and a colleague who signed in during that minute was refused too.

Nobody has been seen refused on the live site: in 90 days of sampled records no answer was a 429. This is for a larger
office, or a hall full of guests on the same wifi.

## The rule now

**Somebody on the team is counted as themselves from their first request. Everybody else is counted as before.**

- Since T-1072 the server holds the sign-in provider's signing keys and the list of the team, from its start. So it
  can tell, before it counts and without asking anybody, whether a token that it has not seen is a colleague's: the
  key it names is held, the person it names is on the list, its time is not over, and its signature and claims stand
  under the same options as in the sign-in check. Then the request is counted for that person, by the id that the
  sign-in check will find too.
- Every other request is counted on its address, as before: no token, a token of somebody who is not on the team, one
  that does not stand, or a key that is not held.
- What somebody on the team reads has a number of its own, 300 a minute. Several computers of an office may share one
  login, and a person's 100 would then be less than their address's was: from five computers on a restart would go
  worse than before. Ten computers with one login need about 270 when they come back and something changes in the same
  minute. What a person changes stays at 100 a minute, on the count that everybody has.
- What makes the server work hard stays on that 100 too: six reads, each of which draws a document or takes a file out
  of the store. They are named in `DEAR_READS` (`rate-limit-identity.ts`): one event's sheet as a PDF, and five for
  platform administrators that send files of a scan or its evidence. The other PDFs have numbers of their own.
- A live line is opened without a token and signs in with its first message. The sign-in is what costs, so it is
  counted, as one request of whoever sends it and on the same count: a colleague's 300, or the 100 of the address. One
  too many is refused before anything is looked up, with the words of any refused request, and the page tries again as
  it does when a line cannot be opened. An opening is counted apart, 300 a minute for an address, so that neither an
  office's own reads nor the guests on its wifi keep its lines shut. A token of more than 8,192 characters, which no
  real one is, is refused there as a message without one is, and not counted: nothing is done for it.

The limiter and the lines count in one store (`minute-counts.ts`). It tells each request its own place in the count. The
library's own store gives out one record that goes on counting. Now that the limiter waits for a check, requests let go
in the same moment would all read its last number, and all would be refused instead of the surplus.

**Why a made-up token still mints nothing.** The limiter has known people by accepted tokens since T-963, and says why
a token nobody has checked is counted on its address: a forger could otherwise write a new one for each request and
never meet a limit. That rule stands. A token counts for a person only after its signature has been checked.

**What the check costs.** It stands in front of the limit, so it is held to numbers itself. What a token says of
itself is read first, and only one that names a held key and somebody on the team, and whose time is not over, has its
signature checked. One of more than 8,192 characters is not looked at. Four of one address are checked at the same
moment and the others wait their turn. After five that have failed in a minute, no more of that address's tokens are
checked until the minute is over, and they are counted on the address as before. With those under way that is eight
failed checks at the most, beside the hundred that the sign-in check makes for an address anyway. A token of this kind
fails only when somebody has made it up, so nobody honest uses the five up. A person has 300 new tokens checked in a
minute, and only one that stands counts among them, so a made-up one takes nothing from the person it names. The
health probes, which are never counted, have no token looked at.

**What an address gains at most.** Nobody who is not on the team gets more requests and sign-ins on lines together than
before, a hundred a minute. An address may open 300 lines a minute in place of a hundred, also when its hundred is used
up; one that does not sign in is closed after ten seconds, as before.

## Who is counted as before

- Everybody, while the provider's keys are not held: from the server's start until the provider has answered for the
  first time, and after five minutes without an answer from it.
- The team, for the first half minute after a day in which nobody came: the list is let go of then and read again.
- The team at one address, for the rest of a minute in which five made-up tokens that name a colleague have come from
  there. That is for tokens the server has not seen; those it knows stay their owner's.
- A colleague's very first sign-in, clients and planners, and whoever comes after the first 500 of the team.

## Tests

- `rate-limit-team.test.ts`: whom a request is counted for, with really signed tokens and a counting stand-in for the
  provider; how many signatures are checked, and how many at the same moment; an office that comes back at once, and
  one request more than each number allows, over real connections; the two lines, also when guests have used up the
  address's hundred; every route that sets a limit of its own, the dear reads, and the ones that are counted by
  address on purpose.
- `rate-limit-team-postgres.test.ts`: the limiter and the sign-in check name a person alike, on real accounts: what a
  colleague changes stays on one count when the list of the team is let go of.
- `ws/line-sign-in.test.ts`: how the sign-in of either line begins: a token longer than any real one is refused before
  it is counted, and the ten seconds begin when the socket's handlers stand.
- `rate-limit-identity.test.ts` as before; it now waits for the limiter's answer, and has the store's own cases.
- Two tests of the planner's refusals read the limiter's text to hold that its window is a minute; they follow its new
  words and hold the same.
- The enquiry form's sixty an hour from one network is held by `public-enquiry-open-evening-postgres.test.ts`,
  unchanged.
