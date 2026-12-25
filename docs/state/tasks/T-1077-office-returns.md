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

Nobody has been seen refused on the live site: in 90 days of sampled records, about 9,000 requests, no answer was a
429. This is for a larger office, or a hall full of guests on the same wifi.

## The rule now

**Somebody on the team is counted as themselves from their first request. Everybody else is counted as before.**

- Since T-1072 the server holds the sign-in provider's signing keys and the list of the team, from its start. So it can
  tell, before it counts and without asking anybody, whether a token that it has not seen is a colleague's: the key it
  names is held, the person it names is on the list, its time is not over, and its signature and claims stand under the
  same options as in the sign-in check. Then the request is counted for that person, by the id that the sign-in check
  will find too.
- Every other request is counted on its address, as before: no token, a token of somebody who is not on the team, one
  that does not stand, or a key that is not held.
- A live line is opened without a token, so its opening is counted on the address: 300 a minute, apart from the
  requests. The sign-in, which costs far more, comes with the line's first message. For somebody on the team it is
  not counted again. For everybody else a hundred a minute from one address are judged, and the next is refused before
  anything is looked up, with the words of any refused request. The page tries again, as it does when a line cannot be
  opened. Both line routes share these numbers.

**Why a made-up token still mints nothing.** The limiter has known people by accepted tokens since T-963, and says why
a token nobody has checked is counted on its address: a forger could otherwise write a new one for each request and
never meet a limit. That rule stands. A token counts for a person only after its signature has been checked.

**What the check costs.** It stands in front of the limit, so it is held to a number itself. What a token says of itself
is read first, and only one that names a held key and somebody on the team has its signature checked. An address with
300 checks in a minute that have failed or are still under way gets no more until the minute is over; its tokens are
then counted on the address. The health probes, which are never counted, have no token looked at.

**What an address gains at most.** On requests, nothing for anybody who is not on the team. On lines, 300 openings a
minute in place of what its requests left of 100, and a hundred judged sign-ins beside its hundred requests instead of
among them.

## Who is counted as before

- Everybody, while the provider's keys are not held: from the server's start until the provider has answered for the
  first time, and after five minutes without an answer from it.
- The team, for the first half minute after a day in which nobody came: the list is let go of then and read again.
- A colleague's very first sign-in, clients and planners, and whoever comes after the first 500 of the team.

## Tests

- `rate-limit-team.test.ts`: whom a request is counted for, with really signed tokens and a counting stand-in for the
  provider; the number of checks; an office that comes back at once over real connections; the two lines; every route
  that sets a limit of its own, and the ones that are counted by address on purpose.
- `rate-limit-team-postgres.test.ts`: the limiter and the sign-in check name a person alike, on real accounts.
- `rate-limit-identity.test.ts` as before; it now waits for the limiter's answer.
- The enquiry form's sixty an hour from one network is held by `public-enquiry-open-evening-postgres.test.ts`, unchanged.
