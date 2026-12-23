# T-1023: a call or a note, kept from anywhere

- Status: built, in review, in the pull request that adds this file. Nothing on screen changes yet, except that a
  client's file can show more lines from the first day: an event that the person's own enquiry, deal or proposal points
  at, with its bookings and what is kept on it. Writing a note from a person, an enquiry, an event or a booking, and
  reading them there, is the next step.
- Impact: 4. Effort: 2 days. Dependencies: T-942 (a client's file, whose reading of what is theirs this uses).
- Source: the venue office's job "log a call or a note". A note could be kept only on a deal. Somebody who rings about
  their enquiry, their event or nothing yet had nowhere for it to go but a colleague's memory, a paper pad, or a deal
  opened to hold it.

## What has changed

- **A note goes on whatever it is about**: a person, an organisation, an enquiry, a deal, an event or a booking, or
  several of them at once. `POST /venues/:venueId/notes` keeps a note, or a call with which way it went, in 1 to 4,000
  characters. Text the database cannot store is refused with the reason (T-949).
- **Pressed twice, kept once.** With an `Idempotency-Key`, a second press, or two at the same moment, is answered with
  the first one's note. The same key with other words, on another person or thing, or from somebody else, is refused
  and nothing is lost. Somebody joined to another record since is still the same person.
- **Whoever works the thing may write on it and read what was written.** The commercial team on a person, an
  organisation, an enquiry and a deal; the venue's floor on an event and a booking. A client, a planner or a supplier
  never, for either. One table says so (`NOTE_ON` in `services/note-links.ts`), and every kind of thing is tested
  against every role.
- **Another venue's record is no record.** Naming one is answered word for word as one that does not exist. A person
  who was merged away is refused with who they became.
- **A call brings the person's last contact forward**, and never back, whichever of two calls at once finishes first.
  The person is the one the note names or, when it names nobody, the one its enquiry or deal is with. A note moves
  nothing, and neither changes, sends or announces anything else.
- **The notes on one thing are read newest first, fifty at a time** (`GET /venues/:venueId/notes`), each with its kind,
  direction, words, writer ("a former colleague" once their account has gone), when, and what else it is on, as far as
  this reader may see that. A person's notes are the notes on whatever is theirs, each once, found the way their file
  finds it. A note on an organisation or a household is read there, and is not among its members' notes nor in their
  files, though the erasure of somebody whose own household it is counts that household's notes as theirs.
- **An event that only a record of theirs points at is theirs too**, in their notes, in their file and in the 24-month
  pass's reading: one their enquiry, deal or proposal names itself, or that was made for one. Whose it is, is decided in
  one place, the erasure's. One that a record of somebody else points at as well is neither's: its notes are read on the
  event.
- **The client's file shows them all**, where it showed a deal's notes. Each keeps the kind it had (`deal-note`), so the
  page that is live today shows them; it links the ones on a deal, as it did.
- **A deal's notes are kept by the same code**, and the deal's own route answers as before. Two things are new there: a
  call kept on a deal now counts as being in touch with its person, and the note carries its venue.
- **Two records of one person joined** bring the notes along, and separating them gives each their own back.
- **An erasure reaches a note by whatever it is on.** One about the person alone (on them, on an enquiry that goes, on
  their own household) is deleted with them; one that is also on something the venue keeps stays there without their
  name. Every kind of thing a note can be on is asked for in one list there, by the compiler.
- **The notes on an event left with nothing else on it go too.** An event made for an enquiry that goes, with nothing
  but notes left on it, is in use no more, and the notes on it alone go too. An erasure, and the pass for an enquiry
  with no person, take the person's full name out of that event's name, with any copy of the enquiry's name, and leave
  what else staff typed there; the pass that keeps the person replaces the name, whatever it holds. When the 24-month
  pass keeps the person and removes only their old enquiry, a note that stays on its event or its hold, and is on no
  person yet, is put on the person, so that their own erasure finds it. From that night Sales reads it too,
  because Sales may read a person's notes and not those on an event or a hold; that is right to do, and the pass is
  switched off in production. What else can stay is under "Open".
- **A note is no contact.** The privacy page promises that somebody is deleted 24 months after our last contact with
  them. A call kept on anything of theirs counts as that (and an email or a meeting, which the page does not write yet);
  a remark about them does not, as an edit to their record does not. A deal's own notes count as they always did,
  whatever their kind. [The runbook](../../operations/erasure-requests.md) says the same, and what to do by hand.

## The table

The deals' `activities` was widened; there is no second table, so nothing written before is left behind and nothing
reads two places. It gains its venue, five more things a note can be on, a call's direction and the press's key. The
database itself refuses a note on nothing, a note on another venue's person, organisation, enquiry, deal, event or
booking, and a direction on anything but a call. A deal's notes still go with the deal; any other thing that is deleted
leaves the note its other links.

The migration (`activity_notes_anywhere`) gives today's notes the venue of their deal and changes nothing else in them.
It gives up, changing nothing, if any one of the locks it takes is not free within five seconds. The API that is live
while it runs still writes a deal's note without a venue, so the database fills that in from the deal.

## Going live, and back

- The migration goes first, as every one does. The API before this change works on the new table.
- There is no reverse file for it (`drizzle/reverse/`), which is a choice left to each migration: it only adds, and
  changes nothing that was already written but to say each note's venue.
- Going back is therefore a revert of the code that is released like any change and keeps the migration's file and its
  journal entry. The image from before cannot simply be put back: once the migration is applied, an image whose journal
  lacks it is refused before it starts ([Reversing a data migration, and rolling back past
  one](../../engineering/deploy-ordering.md#reversing-a-data-migration-and-rolling-back-past-one)). Done so, nothing is
  lost, and deals and their notes work as they did.
- That older code does not know that a note can be on anything but a deal. While it runs do not join two people,
  separate two joined since this change, or erase somebody: notes on a person would stay behind on the record that was
  joined, the separating would fail, and an erasure would leave a note that is on no deal as it was written, or refuse
  where an enquiry is all that a note is on. If the nightly 24-month pass is switched on by then, switch it off while
  the older code runs: it erases as above, and it does not count a call on an event, a booking, an organisation or an
  enquiry with no person as being in touch. Nothing writes such a note until the page does.

## How it is held

- With no database: `notes.test.ts` in the shared types (what a note may say, and the place in a page of them),
  `note-links.test.ts` (each role on each kind of thing), `notes-routes.test.ts` (the route in the whole server) and
  `activity-notes-migration.test.ts` (the migration's own words).
- On migrated PostgreSQL: `notes-postgres.test.ts` for the route, and new cases in the suites of the client's file, of
  joining and separating two people, and of erasing one.
- On PostgreSQL as it was before this change: `activity-notes-migration-postgres.test.ts` runs the migration over
  notes that are there already, one of them on a deal that alone says which venue it is.
- What each run said is in the pull request's description.

## Open

- The page: writing one from a person, an enquiry, an event or a booking, in two presses, and reading them there.
- A deal's own page still lists the deal's notes alone, without a call's direction or what else a note is on.
- A note cannot be corrected or taken back. The deals' notes never could.
- Sales reads a booking in the Diary, but not the notes on it: those are the floor's, by the table above.
- A remark kept on a deal still counts as being in touch for the 24 months, as it did before this change, and one kept
  on anything else does not. Whether the deals should follow is not settled.
- The privacy page does not say yet that the team writes down calls and notes about people. The deals' notes were such
  notes already. Its words are to be agreed before the page that writes one from a person goes live.
- A note that names somebody but is on none of their things is not found by their erasure, nor is one on something
  the venue keeps that waited for the erasure and was written after it. The runbook says to look for both.
- When the 24-month pass keeps a person and removes their old enquiry, their name can stay on what the venue keeps of
  it. No later erasure of theirs looks there, unless something else of theirs leads to it. Among them:
  - a viewing booked from that enquiry, and a hold pencilled from it that has ended since (released, lapsed or lost):
    the title, which has their name in it, the notes, the next step and what staff typed as it ended;
  - a proposal made from it that is on no deal: its title and its versions;
  - a deal made from it that names no main contact: its title, its next step and what staff typed as its stage changed,
    its proposals, and a note on that deal alone;
  - its event: a name staff typed there while something else is still on it, and what they typed in its notes and in
    those of its phases;
  - its layout: the name, and what was typed on it and on its pieces;
  - a note on an event that somebody else's record points at too. It is left on purpose, since it may be about them,
    and the runbook has it read by hand.

  All but the last were so before this change.
