# T-1024: a phone enquiry, kept

- Status: part 1 (keeping the record, migration 0120) is live since 24 December 2026. Part 2 (the box on the desk) is
  built on its branch and waits for the privacy page's words.
- Impact: 4. Effort: three days. Dependencies: T-941 (the sentence read into fields), T-1003, T-1023, T-704 (the spine).
- Source: goal 23, job 1 (log an enquiry taken by phone), and what T-941 left open.

## What went wrong

- Somebody who rang the venue and gave only a phone number could not be kept: every enquiry had to have an email. Such a
  call stayed on paper, or was typed under an address somebody made up.
- Nothing said who had taken a call, and a call answered on the spot counted as an enquiry nobody had replied to.
- A caller the venue already knew by their number was not joined to their record.

## What changes

Part 1 keeps the record and has no screen; "Log a call" on the Enquiries desk is part 2, further down.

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

## Part 2: "Log a call" on the Enquiries desk

- **One box beside the list** (a page of its own on a phone), opened from the desk or from Find. The caller's words are
  typed as on a pad and read into name, phone, email, date, guests, occasion and room, which stay the person's to change. A
  guess says why it is one, and what found no field is named.
- **The date is answered while they are on the line**: the day in words, with what the Diary has in the room asked for.
- **Whoever the venue already knows at that number or address is offered**, and "Somebody else" makes a record of their own
  although others hold the number. A second press that says somebody else, after a first that joined a known person, is
  refused as another call: it is never answered as if a new record had been made. "Somebody else" holds for the number and
  the address it was said of: when another number brings up somebody who was not shown, the press stops once and shows them,
  whether they came up before it or after. A call kept as another one beside the first does not say "Somebody else" again.
  With no answer from the lookup, a choice made before still goes with the call.
- **What is typed is kept** when the box is closed or the desk is left, for the person who typed it. Before the page is
  loaded again a browser on a computer asks, for the words go with the page. Safari on an iPhone asks nothing.
- **A lost answer is said as one.** Nobody can tell whether the call was logged, pressing again never logs it twice, and
  once nothing more can come of it the desk says so where the person is. A call that lands after the desk was left and come
  back to has the list read again.
- **A booking titled by a caller's number or address is not shown so** on the client's own event page, on the room's day
  beside it, or on the Day Board that hallkeepers read, nor there in the words on a short changeover: it is "Viewing", or
  its event's name or occasion. On the Day Board whatever stands beside the number goes with it ("0141 552 2418 (work)").
  The Diary, which the office reads, keeps the title as it was written.
- **A colleague's note of a call is not sent to the AI provider** by either draft (the summary and the message with a
  proposal). The desk says so where it offers the summary. A guest's own words from the form are sent as before.
- **The letter that a hold has moved up** greets "Mr Smith" as "Dear Mr Smith,", and a title alone or words that name nobody
  ("The Smiths", "No name given") with "Hello,".
- **The sentence is read more carefully again**: a number with no area code beside a name, a year of two figures straight
  after a day and its month ("7 Oct 28"), "Weds" beside a date, "12 March, or failing that the 19th". A day is read plainly
  only when the words round it are the event's, or ask for a day; a day for something else ("deposit 12 January", "free on
  Friday for a chat"), or one that has gone by, is let go or marked as a guess. A count with another number beside it that
  may be one too ("for 100, no it's 120") keeps the first, names the other and is marked, and so are four figures that may be
  an hour ("for 1800"). A name of one word ("Barclays"), one that ends in Chambers, one of three words or more that ends in
  House, Hall, Court, Works or Mills, and the name of somebody the caller rings for are marked to be checked. No list of
  words is whole: "after a lunch on Friday she will decide" still gives the Friday with no mark.

## What it does to the enquiries of today

No row is rewritten. Every enquiry there was had an email, so the new rule refuses none of them. The form on the site takes
any name, so there may be one whose guest gave their number for a name (nobody has counted): the nightly join names an event
made for it by its occasion and day, and no longer by the number.

A page opened before this release cannot read an enquiry without an address: its list would say that it could not be
loaded, until the page is loaded again. No screen can make one until part 2 is live, and part 2 must therefore not
ship in the same release as this one. The route can, so it is not to be tried on the live system before then.

## Going back

Until the first call without an address is kept, the release before part 1 can serve again. After that it cannot: an older
API or page cannot list an enquiry with no address. The way back is then a new commit that takes out the route and keeps
the migration and every reader's care for a missing address.

From part 2 the release before it, which holds part 1, can serve again at any time. Two things come back with it: a
colleague's note of a call goes to the AI provider when somebody asks for the summary or the message with a proposal, and a
booking titled by a caller's number or address shows it to its client and on the Day Board.

While moving this onto the calls and notes of T-1023, the spine's written way back was found to fail: it dropped a key those
notes are held by. `docs/engineering/the-spine.md` now leaves that key, says which of its steps are still open, and its suite,
which had been in no gate, runs in the platform database gate again.

## Open

- The privacy page says that everything collected comes from the site's own form. It has to name calls that staff write down
  before part 2 is live.
- Two enquiries from one switchboard are told apart by the extension, which an erasure compares with the number. Left out, it
  would take the one for the other.
- The team's notice of a call is sent after the call is kept. Were the server to stop between the two, the call is in the
  list and nobody is told of it.
- The reminder to staff that a hold runs out has the hold's title as its subject, a number when that is all there is. Only
  staff get it.
- Read weakly still: a company of two words ("Scottish Power rang") is given as the caller's name with no mark; "Meeting on
  Weds for 12" gives no day; "Got engaged on Christmas Eve, looking at summer 2028" guesses Christmas Eve 2028; "Two
  weddings, 14 June and 21 June" keeps the first; "Rehearsal on Friday, wedding on Saturday" guesses the Friday. These last
  three are each marked as a guess.
- A phone number typed into a sentence, a note or a supplier's contact is not taken out by an erasure, as before.
- Hallkeepers take calls too, and are not admitted (T-941).
- A name given later on the enquiry does not reach the person's record, so a contract made through the deal goes on naming
  the address.
