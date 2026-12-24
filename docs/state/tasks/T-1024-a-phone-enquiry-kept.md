# T-1024: a phone enquiry, kept

- Status: built on its branch, part 1 of 2. It stands on T-1003's enquiries desk and on the calls and notes of T-1023
  (migration 0119). T-1022 changes some of the same desk's files: whichever lands second is joined by hand.
- Impact: 4. Effort: three days. Dependencies: T-941 (the sentence read into fields), T-1003, T-1023, T-704 (the spine).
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
  is refused, and names the enquiry; so is one that corrects whether somebody spoke to the caller. A reply that a colleague
  has recorded since makes no difference.
- **An email or a phone number is enough** (migration 0120). `enquiries.email` can be null; the database refuses an enquiry
  with neither, or with blanks for both. A guest's own form still has to give an email.
- **A known caller joins their own record.** By the person chosen at the desk; with none chosen, by the email when one
  is given, and by the number only when none is, if exactly one live person at the venue holds it. So a known number beside an
  address nobody holds makes a new record. A number two people share joins the call to neither, and the answer says so.
  `POST /venues/:venueId/enquiry-intake/known-callers` lists who holds a number or an address: at most five, the venue's
  own, whoever holds both first, then whoever was heard from last.
- **Nobody outside the venue is written to.** The team is told in the app, and the colleague who took the call has the notice
  read already.
- **A decision on an enquiry with no address** sends no email and records no reply. The desk says before the press that they
  have to be rung.
- **The letter that says a hold has moved up** greets by a name and by nothing else: a number or an address gets "Hello,".
- **A call that somebody answered has its event at once.** The call is the venue's first reply, and an enquiry the venue has
  replied to is worked under an event (T-704), made in the same step. An enquiry approved for somebody with no address gets
  its event too. A message left for the team, with nobody spoken to, waits for the first reply as a form's does.
- **A caller who gave no name is listed by their number.** An event, a deal, a proposal or a contract made for them is never
  named by it: the deal takes its occasion, and its proposal, contract and payment take the deal's name; the event takes its
  occasion and day, and has no client name until somebody gives one. That holds wherever an event is
  made: by the routes, by a hold on the Diary, by a deal or a proposal, and by the nightly join of old records, whose text in
  the database migration 0120 changes in its three places and nowhere else. A contract needs an address: once one has been
  added for them, it is made out to the address until their record has a name.
- **Erasure and the 24-month pass** find such an enquiry by its number, when no other live person at the venue holds it.
- **The sentence is read more carefully** (T-941's open points): "31 June", "120pax", "2027-03-14", "before 14 June", "Mr
  Smith's daughter", Hogmanay. A note that opens with the caller, as on a pad ("Sarah Jones, 07700 900123, a wedding"), gives
  their name; one word, two people, or a name before a company is marked to be checked. So is a day that may be a visit's and
  not the event's.

Who may do any of it: the venue's own admin, manager, staff and sales. Everybody else gets one refusal, which never says
whether a venue exists.

## What it does to the enquiries of today

Nothing. No row is rewritten. Every enquiry there is has an email, so the new rule refuses none of them, and none is named by
a number, so the nightly join names their events as it did.

A page opened before this release cannot read an enquiry without an address: its list would say that it could not be
loaded, until the page is loaded again. No screen can make one until part 2 is live, and part 2 must therefore not
ship in the same release as this one. The route can, so it is not to be tried on the live system before then.

## Going back

Until the first call without an address is kept, the release before this one can serve again. After that it cannot: an older
API or page cannot list an enquiry with no address. The way back is then a new commit that takes out the route and keeps
the migration and every reader's care for a missing address.

While moving this onto the calls and notes of T-1023, the spine's written way back was found to fail: it dropped a key those
notes are held by. `docs/engineering/the-spine.md` now leaves that key, says which of its steps are still open, and its suite,
which had been in no gate, runs in the platform database gate again.

## Open

- Part 2: the "Log a call" box on the Enquiries desk and in Find.
- The privacy page says that everything collected comes from the site's own form. It has to name calls that staff write down
  before part 2 is live.
- A phone number typed into a sentence, a note or a supplier's contact is not taken out by an erasure, as before.
- Hallkeepers take calls too, and are not admitted (T-941).
- A name given later on the enquiry does not reach the person's record, so a contract made through the deal goes on naming
  the address.
