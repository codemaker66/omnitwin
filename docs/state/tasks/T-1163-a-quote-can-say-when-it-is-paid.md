# T-1163: every page can read when a quote is to be paid

- Status: In progress
- No migration, no new setting. Nothing new is seen after it is live.
- Impact: 4. Effort: a day. Dependencies: T-1115 (one writer of "accepted", one reader of an agreement).
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices, and when they
  are to be paid. This is the first of three steps for the payments that a proposal agrees.

## What changes

When a quote is to be paid stands today in the terms, or in the message, if it stands anywhere: "25% on acceptance, the rest a fortnight
before". Nobody has worked out what that comes to, or which day it is. Saying it needs two releases: this one, in which every page can read
it, and a later one, in which the office can write it.

- **A saved version of a proposal may say in what parts its total is to be paid**, one to six, and for each what it comes to and the day it
  is due. The last is always the rest, so they come to the total to the penny.
- **The client reads it under the total**, on the page and in print, and again in one sentence where they accept: "£3,222.45 is due on
  acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027." Where a day has passed, both say that the payment is due on
  acceptance, and they say it from the venue's midnight on, also on a page that was open before.
- **The agreement made from that version has it**, in the same words for the client and for the venue, and is signed with it. The desk shows
  it under the latest quote.
- **A client cannot agree to payments that they were not shown.** A yes from a page that did not show them is refused before anything is
  written, with a sentence that says why; the page then shows them, and what was typed is still there.
- **A draft begun from such a version says that its payments are left out**, and saving a version that brings some is refused until the
  office can write them.

## What stays as it is

- **Every proposal and every agreement there is.** One that says nothing of payments looks, prints and reads as it did, and its fingerprint
  is the same to the letter.
- What a client pays is the total, and a deposit is asked for by hand, as today. Nothing here asks for money, sends anything or reminds
  anybody.
- The team's own move to "accepted" and an acceptance written down for a client. That their forms name the payments is part of the next
  step.

## What is kept about people

Nothing new. The payments hold shares, days and amounts, and no word that anybody types. They are kept and erased with their version and
their agreement. An erasure walks every word of a version; a test holds that none of theirs is ever taken for a name.

## Rules

- A percentage is of the whole total, never of what is left; half a penny rounds up.
- The days are worked out as the version is saved and stay as they were agreed, also when the event moves. Where the event had no day, the
  page counts in words ("14 days before your event"), and says the day itself once the event has one. What is stored stays as it was.
- A day has passed by the venue's calendar, wherever the page is read. A payment is still in time on its own day.
- A payment whose day had passed when the client accepted became due that day, and the page names it. For an acceptance that the venue wrote
  down, that is the day it was written. Where the page does not know the day of the yes, it says nothing of days that had passed.
- What the page says of a day that has passed changes at the venue's midnight, also on a page that stands open. A yes to words that have
  changed since they were drawn is not sent: the page shows the new ones, says so beside the button and keeps what was typed.

## Going back

At any time while no version with payments has been saved, which nothing in this release can do. **After the first one no release from
before this may run again**: it would show the client the quote without its payments and still take their yes, and it could open neither to
them nor to the venue an agreement that has them.

**Nothing may write payments before this has been live for a week**, so that no page opened before it is still in use. One that is gets a
refusal and accepts nothing.

## Proof

- The sums against exact arithmetic for 20,000 made-up schedules, the days across a leap year and the changes of the clock, and what may be
  stored: `schedule.test.ts` in the shared types. The fingerprints of three versions and two agreements from before the change are written
  into it.
- On a real database, a version with payments read by the client's page, the preview and the desk, both doors with and without the page's
  word, the agreement copied and signed, and a save that is refused: `proposal-schedule-postgres`. The erasure: `people-erasure-documents`.
- On the pages: `schedule-words.test.ts`, `ProposalPage.payments.test.tsx`, `use-venue-today.test.tsx`, and cases in `ClientContract`,
  `ContractPanel`, `ProposalsDesk` and `proposals-desk-format`.

## Open

- The office writes the payments in the composer, and a venue sets those it usually asks for: the next two steps.
- For the step that writes them:
  - The server works the amounts and the days out itself, from the quote as it is stored and the event's day as it holds it, and compares;
    the shape alone does not hold an amount to its share.
  - The desk knows a save whose answer was lost by its words and its lines (`versionSays`); from then on by its payments too.
  - The forms for an acceptance written down and for "Mark as accepted" say the payments that go with it (`scheduleSentence`).
- A deposit is still asked for by hand and does not take the first payment's sum by itself. Where the two differ the desk says both, and the
  first payment is what counts ([what is paid and what is due](T-NNN-what-is-paid-and-what-is-due.md)).
