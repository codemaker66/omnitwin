# T-1126: a deposit asked for again can be paid from the tab that came back from Stripe

- Status: In progress.
- Impact: 3. Effort: small. Dependencies: none. No migration, no setting and no new route; nothing on the server changes.
- Source: the reading of the whole code from 24 to 26 December 2026.
- Deposits are switched off in production until the Stripe settings are in (`docs/engineering/deposits-and-signatures.md`), so no client has met this there.

## What was wrong, and what changes

A client who comes back from Stripe lands on their proposal, and that tab keeps "came back" in its address. When the venue later withdraws that deposit
and asks for another, the same tab, opened again, said "Waiting for Stripe to confirm your payment…" of a payment that nobody had made, and then that
Stripe had not confirmed one yet. There was no Pay button. Only the link they were first given worked.

- The page now waits for Stripe only while the newest payment page that was opened for the deposit on screen is still open. When none was opened, Pay is there.
- "You left Stripe's page before paying. Nothing was charged." is no longer said of a deposit whose page was never opened.
- Pressing Pay takes the earlier return out of the address first, so Back shows Pay again. A browser that refuses that still sends the client to Stripe.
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
