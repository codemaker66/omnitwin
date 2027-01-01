# T-1126: a deposit asked for again can be paid from the tab that came back from Stripe

- Status: Done, in two requests: #857 and #864, live since 28 December 2026, 17:00 and 19:10 UTC.
- Impact: 3. Effort: small. Dependencies: none. No migration, no setting and no new route; nothing on the server changes.
- Source: the reading of the whole code from 24 to 26 December 2026.
- Deposits are switched off in production until the Stripe settings are in (`docs/engineering/deposits-and-signatures.md`), so no client has met this there.

## What was wrong, and what changes

A client who comes back from Stripe lands on their proposal, and that tab keeps "came back" in its address. When the venue later withdraws that deposit
and asks for another, the same tab, opened again, said "Waiting for Stripe to confirm your payment…" of a payment that nobody had made, and then that
Stripe had not confirmed one yet. There was no Pay button. Only the link they were first given worked.

- The page now waits for Stripe only while the newest payment page that was opened for the deposit on screen is still open. When none was opened, Pay is there.
- "You left Stripe's page before paying. Nothing was charged." is no longer said of a deposit whose page was never opened.
- Once Stripe's page is given, Pay takes the earlier return out of the address before the client leaves, so Back shows Pay again. A browser that refuses that
  still sends the client to Stripe. Since the second change, below, it goes as Pay is pressed.
- A client who has just paid the deposit on screen sees the page wait, as before.

The server still decides whether a payment page may be opened: a second press opens the same page again while it is open, opens another only once that one
is closed, or is told that the deposit is paid or being paid.

## Left as it is, and known

- A client who really came back, while Stripe has not said anything yet, has no Pay for the moment. That is on purpose: they may have paid.
- An old tab does the same when the new deposit's page was opened on another device. It ends when Stripe closes that page, within about an hour.
- A deposit withdrawn in the moment its page is paid, or while Stripe cannot be reached, can still be paid. Staff are told so as they withdraw it, and
  the desk shows the payment once Stripe reports it. If they ask for another deposit all the same, the client who paid comes back to the new one, with Pay
  and no word of what they paid. Before, that tab went on waiting; the link they were first given always showed Pay. The mend belongs on the server,
  before deposits are switched on.

## Checks

- 6 new cases: 5 are red without the change, and the sixth holds what must stay. All 23 of the file are green.
- Looked at in a browser at 390 and 1280 pixels, with made-up answers: the new deposit in the old tab, a client who has just paid, Pay and then Back, Stripe
  out of reach, and a deposit that cannot be read.
- Two readers before it went live: one who had not seen it, and the release lead. Every other test and browser case: the pull request's own run on hosted machines.
- Not tried: a real Stripe page, a real phone.

## Second change: a press whose answer never comes

- Found in a browser by the reader of the first change. In that same tab the client pressed Pay, the server opened a page for the new deposit, and its
  answer was lost: the line dropped, or the client loaded the page again before it came. The tab still said "came back" and there now was an open page, so it
  said "Waiting for Stripe to confirm your payment…" again, then that Stripe had not confirmed one, and had no Pay for up to an hour. After a dropped line that
  stood beside "could not be opened. Nothing was charged. Please try again." Nobody could be charged twice by it.
- The earlier return is now over as soon as Pay is pressed, whether or not an answer comes. Pay stays, and a second press opens the same page again.
- "You left Stripe's page before paying" goes at the press too, so when a press fails the page gives the reason for that press alone.
- Known: when Stripe says that the page was paid before it has reported the payment, the tab says "This deposit has been paid, or is being paid." and still shows
  Pay, as the link they were first given does. A press then gets the same answer again.
- Checks: 5 more cases, all red without this change: the lost answer in that tab, and the words after four ways a press can fail. All 28 of the file are green, and the 4
  of the page that brings the client back. Ten answers to a press, in nine states of the tab each, were compared before and after.
- Looked at in a browser at 390 pixels with made-up answers, in a tab that came back and in one that had left: the page loaded again before the answer, the client gone
  and Back again, and the line dropped. Each time Pay is there, the address is clean, and a second press reaches Stripe. A client who has just paid still sees the page wait.
- `scripts/check.sh` (lint, types and the tests related to the change) on one of GitHub's machines, green, and a reader who had not written it. Every other test and browser case: the
  pull request's own run.
- Not tried: a real Stripe page, a real phone.
