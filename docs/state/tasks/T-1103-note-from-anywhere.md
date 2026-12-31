# T-1103: a call or a note, written down from any page

- Status: built on its branch. No test, type check, lint or browser had been run on it when this was written: what each
  run said is in the pull request's description.
- Impact: 4. Effort: three days. Dependencies: T-1023 (the record and its route), T-1024 (the box that logs a call), which
  must be live first.
- Source: goal 23, job 11 (log a call or a note), and what T-1023 left open: writing one from a page, reading them there,
  and taking one back.

## What went wrong

- T-1023 (#772) keeps a note on whatever it is about, but only a deal's page could write one, and only on that deal.
  Somebody who rang about their wedding was written on paper, or in a deal somebody had to find first.
- The notes that were kept were read on the deal and in the client's history, each called "Note", with nobody's name and
  no word of who rang whom.
- A note put on the wrong person stayed there. It could be neither corrected nor taken back.

## What changes

- **"Write down" stands beside Find on every page with the staff header**, on a phone too, for whoever may write on
  something at their venue. It opens on one field. Two presses and the words keep a call with nothing open first.
- **Whom it is about is on the screen before it is kept.** The record that is open on the page comes first. Otherwise the
  names in the words are looked up: one clear match is filled in, by name, occasion and day, and the button says where
  the note goes. A clear match is somebody or something named whole. A telephone number, an address, an organisation or
  an event finds whoever has it, and is taken only while nobody else is named beside it: a new caller can ring from a
  client's office. A caller nobody here knows, who names a client in passing, is offered as a new enquiry, and the
  client's record is left alone. Two that fit alike are both shown and neither is taken. Where two of one name would read the same, each
  has the address and number they are reached by; two deals have those of their client. A deal that is lost or archived
  says so. With no match, a search finds them. When the names cannot be looked up
  the box says so, also of a note that earlier words had put on somebody, and a press that was waiting for them keeps
  nothing.
- **A record that is open does not hold on to a note about somebody else.** When the words name another client whole, the
  box says so and waits: "Put it on" them, or "Keep it on" the one that is open. Whoever could only be meant is named
  beside it, and holds nothing up. A note begun on one record and finished on another stays where it was begun, and says
  that another is open now, with one press to move it.
- **A deal or an enquiry that was given to somebody else** since it was shown keeps nothing said about the person before:
  the API refuses (409 `NOT_THEIRS_NOW`) and the box looks the person up again.
- **Somebody with one enquiry or deal open** has the note on both. With several it goes on the person alone, unless the
  words give the day of just one or name the deal, and the box says so.
- **A call from somebody new goes on to "Log a call"** with the words as they were written, when they name nobody the venue
  knows and hold a day, a number of guests, a phone number or an address.
- **Call or note is read from the words**, with who rang whom, and can be changed. A note is what it is when the words do
  not say. The box says that a call counts as being in touch, and with whom, only where it does.
- **The words stand in no address.** `POST /venues/:venueId/notes/about` looks them up, and its answer is not to be stored.
  It looks at this venue alone and at the kinds the reader may write on: Sales are offered no event and no booking,
  a hallkeeper nothing else, and no answer hints at another venue's record.
- **A lost answer, a second press, a page left halfway.** Each note has one key from the first press on, so it is kept
  once. When no answer came the box says that nobody can tell. What is written waits for its writer through a closed box,
  another page and an answer that never came, the header shows that something waits, and nobody else who signs in sees
  it. It lives in the open page alone: signing out, or closing or reloading the tab, asks first and then lets it go.
- **A note on an organisation is read with each of its people**, whoever leads it or belongs to it, on their page and in
  their history. Somebody who has left it reads no more of it there.
- **An erasure takes the person's full name and address out of every call and note of the venue**, whoever it is on
  ([the runbook](../../operations/erasure-requests.md)).
- **They are read where people look**, newest first, fifty at a time, with who wrote each, what it was, which way a call
  went, and the day, year and time on the venue's clock: on the client's page, the enquiry, the booking in the Diary and
  the slot that is open on the Day Board. A deal's timeline says the same of its own. The client's history leaves them out
  where the list stands beside it. The Day Board's wall shows none.
- **A booking's note is its event's too**, and whoever opens the booking reads both.
- **Whoever wrote a note can take it back for ten minutes** (`DELETE /venues/:venueId/notes/:noteId`), from Write down or
  where it is read. The row is deleted, nobody reads it after, and its words are in the box again to go where they belong.
  When no answer came, the box offers the note until one does, also after the ten minutes. The next press then finds it
  gone, if the first one took it, and puts the words back all the same. That lasts for as long as the page is open: while
  the note is on its way back, and until an answer says what became of it, signing out, or closing or reloading the tab,
  asks first and names it, as it does for one being written. While another note is being written nothing is
  taken back: the page says to keep or discard that one first, because the words go to the same field. Whoever may no
  longer write there reads that the note stays where it is. An answer is waited
  for half a minute from the press, and whoever has left the page meanwhile is told by a notice how it ended, and what the
  note is on.
  No migration was needed. A call that brought the last contact forward leaves it there: what stood before it is not on
  record, and a time set too early could have the person's record deleted too soon.
- **No client, planner or supplier reads a note or is sent one.** The venue's team reads them, each role what it may write
  on, and so do Venviewer's administrators, at any venue. The box names both. Every file that names the table is listed in
  a test with who may ask it, and the same test walks the imports of everything that writes to the AI provider and finds
  no way to one of them.

## How it is held

- With no database: `note-about.test.ts` in the shared types, `names-in-words.test.ts` (which name the words say, and when
  one is clear), `notes-routes.test.ts`, `notes-readers-guard.test.ts`.
- On migrated PostgreSQL: `notes-about-postgres.test.ts` (another venue's person, two of one name, somebody merged, somebody
  erased, each role on each kind, taking one back in time and too late).
- In the web app: `note-draft`, `note-records`, `notes-api`, `notes-css`, `NoteBox`, `NotesOn` and
  `DashboardLayout.write-down`, with cases in the suites of each page that shows the notes.
- In a browser: `write-down.spec.ts`, two cases counted in `.github/gpu/`, and the everyday job
  `job-11-write-down-a-call`, which counts the presses on the whole product and has a colleague read the note.

## Going live, and back

The API goes first. Until it does, the box says that the names could not be looked up and keeps every word. A page opened
before this release knows nothing of the box and works as it did. Going back needs nothing: notes that were kept stay, and
the release before reads those on a deal and shows a person's in their history, as it did.

## Open

- A note cannot be corrected. Within ten minutes it can be taken back and written again; after that it stays.
- A deal's page lists the newest hundred notes, with no "Older", and its times carry no year.
- An event's own page is what a note is about while it is open, but shows no list of them. They are read on its bookings.
- An organisation has no page of its own: a note kept on one is read on the pages of its people.
- Sales read a booking in the Diary but not the notes on it, which are the floor's (T-1023).
- A name is found by the whole of it. "Elaine rang" offers the Elaines there are and takes none, and a name misspelt in the
  words has to be searched for.
- When the call was is not asked. The record holds when it was written down, and the box says so.
