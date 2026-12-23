# T-1024: a phone enquiry, kept

- Status: built on its branch, part 1 of 2. It lands after T-1003 and T-1022, whose changes to the enquiries desk it
  stands on, and after migrations 0117 and 0118.
- Impact: 4. Effort: two days. Dependencies: T-941 (the sentence read into fields), T-1003, T-1022.
- Source: goal 23, job 1 (log an enquiry taken by phone), and what T-941 left open.

## What went wrong

- Somebody who rang the venue and gave only a phone number could not be kept: every enquiry had to have an email. Such a
  call stayed on paper, or was typed under an address somebody made up.
- Nothing said who had taken a call, and a call answered on the spot counted as an enquiry nobody had replied to.
- A caller the venue already knew by their number was not joined to their record.

## What changes

This part keeps the record. It has no screen yet: "Log a call" on the Enquiries desk is part 2.

- **`POST /venues/:venueId/enquiry-intake`** keeps the confirmed call as an enquiry: submitted, by phone, with who wrote it
  down, the words as typed, the room they asked for or the venue's first, and the call itself as the venue's first reply
  when somebody spoke to them. The enquiry, its history, the person, the guest lead and the reply are written together
  or not at all.
- **One press is one enquiry.** Each press carries a key. The same press again, after an answer that never came or twice at
  once, is answered with the enquiry the first one made (200, `idempotency-replay: true`). The same key with other details
  is refused, and names the enquiry.
- **An email or a phone number is enough** (migration 0119). `enquiries.email` can be null; the database refuses an enquiry
  with neither, or with blanks for both. A guest's own form still has to give an email.
- **A known caller joins their own record.** By the person chosen at the desk; with none chosen, by the email, or by the
  number when exactly one live person at the venue holds it. A number two people share joins the call to neither, and the
  answer says so. `POST /venues/:venueId/enquiry-intake/known-callers` lists who holds a number or an address: at most five,
  the venue's own, whoever was heard from last first.
- **Nobody outside the venue is written to.** The team is told in the app, and the colleague who took the call has the notice
  read already.
- **A decision on an enquiry with no address** sends no email and records no reply. The desk says before the press that they
  have to be rung.
- **A caller who gave no name is listed by their number.** An event, a proposal or a contract made for them is never named by
  it.
- **Erasure and the 24-month pass** find such an enquiry by its number, when no other live person at the venue holds it.
- **The sentence is read more carefully** (T-941's open points): "31 June", "120pax", "2027-03-14", "before 14 June", "Mr
  Smith's daughter", Hogmanay. A note that opens with the caller, as on a pad ("Sarah Jones, 07700 900123, a wedding"), gives
  their name; one word, two people, or a name before a company is marked to be checked. So is a day that may be a visit's and
  not the event's.

Who may do any of it: the venue's own admin, manager, staff and sales. Everybody else gets one refusal, which never says
whether a venue exists.

## What it does to the enquiries of today

Nothing. No row is rewritten. Every enquiry there is has an email, so the new rule refuses none of them.

A page opened before this release cannot read an enquiry without an address: its list would say that it could not be
loaded, until the page is loaded again. No such enquiry can be made until part 2 is live, and part 2 must therefore not
ship in the same release as this one.

## Open

- Part 2: the "Log a call" box on the Enquiries desk and in Find.
- The privacy page says that everything collected comes from the site's own form. It has to name calls that staff write down
  before part 2 is live.
- A phone number typed into a sentence, a note or a supplier's contact is not taken out by an erasure, as before.
- Hallkeepers take calls too, and are not admitted (T-941).
