# T-1072: nobody on the team waits for the sign-in service after a quiet spell

- Status: in review, in the pull request that adds this file.
- Impact: 5. Effort: a day. Dependencies: none. No migration, no new setting.
- Source: a search for the waits that could become ten times shorter, 24 December 2026.

## What was slow

Every signed-in request is checked with two things that only the sign-in provider (Clerk) knows: its signing keys, and the
person's verified email address, which the tokens it issues by default do not carry. The API kept both for five minutes. So
whoever came first after a quiet spell waited for both, one after the other, before the page could ask for anything: about 0.6
seconds at the provider's own pace. Several requests at once each read the keys for themselves.

And when the provider did not answer, the API said "Invalid or expired token", and the page suggested signing in again, which
mends nothing.

## How it works

- **Both are read ahead**, at the start and every half minute from then on (`middleware/sign-in-ready.ts`): the keys, and the
  verified details of the whole team in one question. Somebody at work or back from lunch finds them there.
- **What an answer is worth**: five minutes at most, counted from the question. A
  notice from the provider ends a person's verdict at once, and wins over an answer that was already on its way. For five minutes
  after it only an answer about that person alone counts: nobody promises that the provider's list is as new as its notice. The
  same holds after the provider refused somebody who was asked for alone.
- **Everybody who has to wait shares one question, and nobody waits longer than five seconds for an answer.** The question itself
  stays open for 25 at most, and an answer that comes late counts for the next request: with a provider that takes six seconds nobody would
  get in otherwise, however often they tried. One that was lost on the way, or met a fault of the provider's own, is put a second
  time. One that has no answer after five seconds is put again beside the one still open, and so every five seconds. The first
  answer to any of them counts; one that fails without an answer ends nothing while another is open.
- **The library still judges every token**, with every option it is given, and its own client reads the keys. An answer about them
  that cannot be read here is left to the library's own check, so the worst that can come of it is the wait of before.
- **The provider cannot be asked**: nobody is let in but on an answer of its own that still counts. Whoever is refused is told why
  (503, `SIGN_IN_UNAVAILABLE`), and the access card says "The sign-in service is slow or not answering, so we could not check
  your venue access. Try again in a moment."
- **The pages know that such a refusal means that nothing was done.** A save is told as not saved, not as one that may have
  arrived (`senderNotChecked` in `lib/may-have-landed.ts`, used there and in `answer-unknown.ts`), and a public layout opens as it
  does for a guest.
- Requests and the live lines (the Diary, two people in one layout) go through the same door. A line stays open for hours and is
  asked for nothing at its next step, so it opens on an answer about that person alone, at most five minutes old, and waits for a
  new one after a pause.

## Decided, and why

- **The team is read from the database, not remembered from who came by.** Every release starts the server anew, often many times
  a day, and a list of who came by would be empty each time. The team is whoever holds a venue role or a platform role on a linked
  account, 500 at most. Clients and planners are asked for as they come, as before.
- **No query on a timer.** The list is read at the start and then only within a minute of somebody's request or of a notice from
  the provider, so the database falls asleep up to a minute later than before. One reading always comes half a minute or more after
  the last request, so whoever was taken off the team, in whatever way, is no longer asked for a minute later. A day after the last request the list
  is let go of altogether.
- **What is kept of people**, in memory only: their verdict, and after a notice or a refusal that account's id, also when the account
  is gone; the first look after five minutes deletes both. The ids of the team until a day after the last request. Nothing is
  written down or logged. Somebody on the team is asked for also before they first come.
- **Somebody back after five minutes of silence** is asked for anew at that moment, as before. When the verdict held is less than
  a minute old they do not wait for the answer; their next request is judged by it.
- **How soon a change at the provider counts here:** with a notice at the next request. Without one at most five minutes after
  the provider's last answer, and for the team usually within half a minute.
- **A question is given up after 25 seconds**, before the next look, so that each look finds the old one gone and asks anew. Its
  connection is not: the library has no way to end it, so with a silent provider it stays open until the runtime ends it (by default
  after five minutes; not measured). That is some 60 at a time for the keys, and as many for each person who goes on waiting.
- **A question without an answer is put again beside the old one, not in its place, and by nobody who comes.** A question that dies
  without a word would otherwise keep everybody out until it is given up. The old one stays open because with answers of six seconds
  a question that replaced it would never be answered in time. An answer to a later one counts from the first, so for a little less
  long. The list of the team is asked for once a look: nobody waits for it.
- **"Too many", a lost question and a fault of the provider's own are no answers.** When a later question meets one of them, the older
  one may be about to be answered, and ending the row there would throw that away. "No such person" and "not allowed" are answers.
- **The looks have a scope of their own in the error reports**, so that the report of somebody's request does not carry them.
- **Both are asked for every half minute.** The keys' address has no limit on requests; one rhythm is one timer. A look that
  fails is repeated half a minute later and not sooner, and what is held is good to its five minutes, so nine looks may fail
  before anybody notices.
- **Only the server that people use does this.** It is an option of `buildServer` that the start of the server asks for; a test
  that builds a server asks nobody. One timer at a time; it stops with the server and does not hold the process open.

## Questions to the provider in a day

Its limit is 2,000 in ten seconds; the address of the keys has none.

| People on the team | For the keys | For the team | Together | Most in ten seconds | ...while the provider is silent |
|---|---|---|---|---|---|
| 5 | 2,880 | 5,760 | 8,640 | 3 | 4 |
| 100 | 2,880 | 5,760 | 8,640 | 3 | 4 |
| 500 | 2,880 | 28,800 | 31,680 | 11 | 12 |

One more for each person who comes for the first time or after five minutes (before: two when they come at one moment). While the
provider is silent there are two more in ten seconds for each person who comes and for whom no answer is held.

## Measured

Before and after in one job on a hosted machine, turn about, with the finished code. A question to the database takes 11 ms there and
a new connection 37 ms more; a stand-in for the provider answers at the pace measured for the real one (0.3 s a question). In
milliseconds: the middle, and from the fastest to the slowest.

| What a person does | Before | After | Times |
|---|---|---|---|
| After five quiet minutes: "who am I" | 661 (660 to 664) | 65 (64 to 66) | 10 |
| After an hour: "who am I" | 661 (659 to 663) | 65 (64 to 67) | 10 |
| After five quiet minutes: an open desk's six lists together | 751 (747 to 757) | 153 (147 to 164) | 5 |
| After five quiet minutes: a whole page ("who am I", then the six) | 814 (810 to 823) | 215 (211 to 220) | 3.8 |
| At work: "who am I" | 12 (11 to 13) | 13 (12 to 14) | the same |
| At work: a whole page | 111 (105 to 114) | 112 (108 to 115) | the same |

Twelve goes each way. Once also by the real clock, after 305 seconds of rest: a page took 819 before and 217 after.

Twenty people at one moment, "who am I", three goes each way: two seconds after the server started 729 before (the slowest of them 736)
and 104 after (the slowest 115); at the very moment of the start 748 and 695, because then everybody still has to wait, though for
one shared question about the keys and no longer for twenty.

What it costs: with a team of forty a look takes 27 ms of the processor every half minute, with 500 people 48 ms and six questions
to the provider. "Who am I" beside such a look takes 13 ms, and 12 without one (the slowest 16; 66 in an earlier run). Forty looks
left 1 MB more in memory at most.
The one question to the database finds 500 people among 20,500 in 3 ms.

## The provider in trouble

Ten minutes by the clock for each, before and after side by side. One person at work asks every five seconds; another of the team
comes back after five and a half minutes, and so does a customer, whom nobody asks for ahead of time and who presses again a
second after every refusal.

| The provider | At work, before | At work, after | Back after the break, before | after |
|---|---|---|---|---|
| answers 3 s late | all 120 let in, one after 6.6 s | all 120, within 21 ms | in after 3.3 s | in after 67 ms |
| answers 6 s late | all 120 let in, one after 12.0 s | all 120, within 19 ms | in after 6.0 s | in after 67 ms |
| is silent | let in for 5 minutes, then no answer within 25 s | let in for 5 minutes, then 503 after 5 s | no answer within 25 s | 503 after 5 s |
| refuses everything | let in for 5 minutes, then 401 after 3.1 s | let in for 5 minutes, then 503 after 0.35 s | 401 after 3.5 s | 503 after 0.35 s |
| breaks every second connection | 119 of 120 let in, one 403 | all 120 let in | 403 after 0.06 s | 503 after 0.36 s |

The customer: with a provider 3 s late in after 3.3 s, before and after. With one 6 s late in after 6.0 s before; after, told 503 at 5.0 s
and in at the second press, also 6.0 s after coming. With every second connection broken in at the first try, before and after. While
the provider is silent or refuses everything, not in, before and after.

The last row: the stand-in loses exactly every second question. A look asks two, so after the first look it was the list of the team
that was lost every time; the person back was therefore asked for alone, at the same moment as two others, and both tries were lost. The
next press asks anew. When losses fall by chance, both tries go at most one time in four, and one in a hundred when every tenth
connection breaks; before, with one try, one in two and one in ten (calculated). A third try would make the first of these one in
eight and keep everybody waiting longer for a provider that is really gone, so there is none.

When the provider was well again after ten minutes of refusals the first request was in after 0.67 s, before and after. After ten
silent minutes whoever comes waits for the next question, which goes out five seconds after the last one at most, or with the next
press once the row of five is given up: in after 3.7 s when the provider came back two seconds into one, and after 6.7 s at the longest
of sixty moments (by a moved clock); before after 0.67 s.

When a single question dies without a word while the provider is well, whoever is held notices nothing. If it is the one about a
customer, they are told after five seconds and in at the second press, 6.0 s after coming; before, they had no answer in 77 s, and by
a moved clock were not in within 400. If it is the very first one for the keys after a start of the server, everybody is in at the
second press, after 6.3 s; before after 0.6 s (by a moved clock).

Slow answers with single questions lost or refused among them, by a made-up provider and a clock moved by hand: 1,000 people one after
the other for whom nothing is held, each pressing again a second after every refusal. In after, in seconds, before and after:

| The provider | Half | Nine of ten | 99 of 100 | The last | Presses each |
|---|---|---|---|---|---|
| needs 6 s, loses one question in three | 6.0, 6.0 | 8.1, 6.4 | 10.4, 7.8 | 12.5, 10.2 | 1.5, 2.1 |
| needs 9 to 12 s, answers one in three with "too many" | 11.0, 10.9 | 12.7, 13.1 | 15.1, 15.3 | 17.8, 18.1 | 1.5, 2.8 |

In the second row nine of ten and more are in 0.2 to 0.4 s later than before, and in both they press more often: they are told after
five seconds.

In a browser at 1440 by 900 and 390 by 844, with the provider refusing everything: whoever arrives meets the access card with its new
words, and one press of "Check my access" opens the deal once the provider is well (1.3 and 0.8 s). Whoever is writing a note on it
keeps their words in the box, is told "The note did not save. Your words are still here.", as before, and adds it, once, with the same
press afterwards. With a provider six seconds late somebody at work has the deal after 0.4 s, before and after. Somebody who has just
joined the team, whom no look has asked for yet, had it after 6.5 s before; now they are told after 5.5 s and have it after one press,
6.8 s after coming. This person, and the customer above, are worse off than before by one press.

## Checked

- `clerk-keys.test.ts`, `clerk-email-team.test.ts` and `sign-in-ready.test.ts` (`middleware/`) count the questions put to a stand-in
  for the provider and move the clock by hand; the tokens are really signed and the real library judges them.
  `sign-in-unavailable.test.ts` holds what a request is told, and `sign-in-ready-postgres.test.ts` who is on the team, on a real
  database. `WorkspaceAccess.test.tsx` holds the words of the card.
- Each of 82 rules of the finished code was taken out alone, from a start where all 233 cases about them were green: a
  case about that rule went red every time. One of them is that the real start of the server asks for all this
  (`START_OPTIONS` in `index.ts`): without it everything would work and only be slower.
- The error report of a request carries none of the looks' questions: with the project's own reporting and a stand-in that receives the
  reports, 0 entries after 408 questions, and 100 when the looks have no scope of their own.
- Two older tests changed. In `clerk-token-email-gate.test.ts` the provider had no stand-in and could not be asked, which is a 503
  now: it has one that knows nobody, and expects the same 403 as before. In `clerk-email.test.ts` the lookup that fails now fails
  every time, because a lost question is put a second time; what the case expects is untouched.
- Joined with T-1050 (#815) and T-1057 (#818). The first touches the same lines: its log line of a failed lookup, without
  addresses and numbers, stands as it was, and says the kind of failure where the library gives no words. Its enquiry form asks no
  sign-in, so it never meets the new 503.
- `scripts/check.sh`, the 2,748 cases of the API around the change and 404 cases of twenty-one database suites pass on hosted
  machines, on top of T-1050 and T-1057. The web's whole suite (24,558 cases) and the three database gates whole (platform, event
  access, integration: 2,839 cases) passed on the head before the last mends, which touch seven files of the API, four of them tests,
  and three notes; the pull request's own checks run them on this one.
- One condition in the planner's store (`editor-store.ts`), so the graphics check runs too; nothing that draws changes.

## Not tested

- The real provider. The stand-in answers in the form of its documentation and of the library that is installed.
- Whether its list of people refuses the whole question when one id in it is not well formed. Then the log says
  `sign_in_ready.failing` and everybody is asked for as they come, as before.
