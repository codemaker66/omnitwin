# T-1077: an office comes back after a restart of the server

- Status: In review.
- Size of the win: medium. Risk: medium.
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

A token counts for a person only after its signature has been checked, as since T-963. The check asks nobody. The
health probes, which are never counted, have no token looked at.

## Who is counted as before

- Everybody, while the provider's keys are not held: from the server's start until the provider has answered for the
  first time, and after five minutes without an answer from it.
- The team, for the first half minute after a day in which nobody came: the list is let go of then and read again.
- A colleague's very first sign-in, clients and planners, and whoever comes after the first 500 of the team.

## Measured

One clean machine, before and after at the same time, made-up people, the database 11 ms away as in production. The
pages are simulated by the rules of their own code, three on each computer, and one change is made in the Diary three
seconds after the release. The code measured is this change on master 6c58bf9c4e9. It was then laid on c42d737bcc1,
which has T-1100 in it; no line of it changed but two rows added to a test's table.

| the office | requests refused, before | now | pages left on old data, before | now |
|---|---|---|---|---|
| a login each, 3 computers | 0 of 63 | 0 of 63 | 0 of 9 | 0 |
| a login each, 10 computers | 70 of 148 | 0 of 215 | 11 of 30 | 0 |
| a login each, 20 computers | 261 of 272 | 0 of 421 | 40 of 60 | 0 |
| a login each, 50 computers | 392 of 406 | 0 of 1,051 | 58 of 150 | 0 |
| one login, 3, 5 and 6 computers | none | none | none | none |
| one login, 8 computers | 33 of 128 | 0 of 169 | 4 of 24 | 0 |
| one login, 10 computers | 70 of 156 | 0 of 212 | 10 of 30 | 0 |
| **one login, 20 computers** | 239 of 294 | **129 of 331** | 35 of 60 | **38 of 60** |

One login on 20 computers is over the limit before and after. Fewer requests are refused, but 38 pages stay on old
data where it was 35. At the next change, a minute later, none was refused and every page was up to date; before, 76 of
172 were refused and 40 pages stayed on old data.

With 50 computers 808 of 1,000 tries to open a live line were refused before, and 0 of 250 now. What is no longer
refused has to be answered: with 20 computers the middle answer of that rush took 0.9 seconds and the last 2.0, with 50
computers 1.9 and 4.1.

An office of ten computers and the guests on its wifi in the same minute, two rounds together:

| in the same minute | guests | a guest's own plan refused, before | now | the office's reads refused, before | now | its live lines refused, before | now |
|---|---|---|---|---|---|---|---|
| the office comes back after a release | 10 | 16 of 20 | 0 of 20 | 138 of 520 | 0 of 520 | 0 of 100 | 0 of 100 |
| | 20 | 32 of 40 | 0 of 40 | 154 of 520 | 0 of 520 | 0 of 100 | 0 of 100 |
| | 30 | 50 of 60 | 13 of 60 | 169 of 511 | 0 of 520 | 1 of 100 | 0 of 100 |
| | 50 | 85 of 100 | 56 of 100 | 163 of 469 | 0 of 520 | 15 of 100 | 0 of 100 |
| the office opens its pages one after the other | 10 | 8 of 20 | 0 of 20 | 38 of 574 | 0 of 580 | 0 of 100 | 0 of 100 |
| | 20 | 20 of 40 | 0 of 40 | 54 of 542 | 0 of 580 | 15 of 100 | 0 of 100 |
| | 30 | 36 of 60 | 13 of 60 | 68 of 516 | 0 of 580 | 30 of 100 | 0 of 100 |
| | 50 | 66 of 100 | 56 of 100 | 85 of 476 | 0 of 580 | 50 of 100 | 0 of 100 |

Without guests nobody was refused, before or after. A plan sent to a guest, the enquiry form and what the office changed
were never refused, before or after. A guest who makes a plan of their own is counted on the address, as before: from
about 30 in one minute some are refused.

## Tests

- `rate-limit-team.test.ts`: whom a request is counted for, with really signed tokens and a counting stand-in for the
  provider; an office that comes back at once, and one request more than each number allows, over real connections;
  the two lines, also when guests have used up the address's hundred; every route that sets a limit of its own, the
  dear reads, and the ones that are counted by address on purpose.
- `rate-limit-team-postgres.test.ts`: the limiter and the sign-in check name a person alike, on real accounts: what a
  colleague changes stays on one count when the list of the team is let go of.
- `ws/line-sign-in.test.ts`: how the sign-in of either line begins: a token longer than any real one is refused before
  it is counted, and the ten seconds begin when the socket's handlers stand.
- `rate-limit-identity.test.ts` as before; it now waits for the limiter's answer, and has the store's own cases.
- Two tests of the planner's refusals read the limiter's text to hold that its window is a minute; they follow its new
  words and hold the same.
- The enquiry form's sixty an hour from one network is held by `public-enquiry-open-evening-postgres.test.ts`,
  unchanged.
- Every address of the API, 450 of them, was asked without a sign-in, in the code before and in this one: each has
  the same number as before, but for the opening of the two live lines, 100 a minute before and 300 now.
- 45 rules were taken out one at a time, and a test noticed each.
