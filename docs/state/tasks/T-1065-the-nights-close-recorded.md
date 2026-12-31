# T-1065: the night's close, recorded

- Status: in review, in the pull request that adds this file. Nothing on screen changes with it.
- Impact: 4. Effort: 3 days. Dependencies: the lock-up checks (`venue_building_checks`), the room facts, supplier
  arrivals.
- Source: the venue office's job "close the building". What was used, what was broken and what the building needs lived
  on a paper pad and in the memory of whoever locked up; the office learned of a broken chair when somebody happened to
  say so, and what should have been charged for was not.

## What has changed

- **A night can be closed, once, for the whole building.** The floor keeps when the last guest left, what was used, what
  was damaged, with photographs, and notes about the building. Each thing used, damaged or noted is a record of its own,
  so two people can write at the same time, and one sent twice from a tablet is kept once. When the last guest left is
  one line on the night: anybody on the floor may correct it from what they read, and the line before is not kept.
- **Nothing the product knows is asked again.** The rooms used, their Done and Cleaned facts, when an event ended, the
  lock-up checks and the suppliers still in are read with the night.
- **The office looks through it afterwards.** For each thing used or damaged it says an amount, or that nothing is
  charged. That charges nobody and sends nothing. A thing written later makes the night one to look at again, and so
  does one that the office changes or takes away after it had decided on it.
- **A tablet without signal counts.** Each press carries its own moment, and that moment decides whether it was in time.
- [The note](../../engineering/night-close.md) holds the rules, who may do what and the limits.

## The three questions this record answers

1. **Photographs of damage can show people, and notes can name them.** A photograph is kept for twelve months after its
   night and then deleted, as the contact of a supplier on the day is after a year. The words and the amounts stay as the
   venue's record of its building. The venue's floor and office see it, the amounts only the office, and Venviewer's own
   platform administrators see all of it, at every venue, the amounts and the photographs too. Nobody else sees any of
   it. An erasure takes the person's full name and email address out of the words of every night of the venue, whoever's
   booking it was, and lets go of the photographs of what was written on their own bookings. The names of the staff who
   wrote, closed and reviewed stay, as on a lock-up check (the owner's decision, 12 November 2026). The nightly pass
   that erases somebody 24 months after the last contact runs the same erasure, so it does the same here; somebody it
   keeps for a booking or a contract stays named, and their photographs go at twelve months. Something written on a
   night is not being in touch with anybody: it keeps nobody, and moves nobody's 24 months. **The privacy page
   says none of this yet: its words are the owner's, and no screen may write a night before they are agreed.**
2. **The nightly clean-up knows the new kind of picture from this release on**: one that nothing names goes after a day,
   one that is kept goes after its twelve months, the stored picture before its row.
3. **Going back** is a revert of the code that is released like any change and keeps the migration's file, its journal
   entry and the tables. The image from before cannot simply be put back: once the migration is applied, an image whose
   journal lacks it is refused before it starts ([Reversing a data migration, and rolling back past
   one](../../engineering/deploy-ordering.md#reversing-a-data-migration-and-rolling-back-past-one)). Once a night is
   written on the live site, forward only: the older code would neither delete a photograph in time nor take a name out
   of a note.

## Open

- The two screens: "Close the night" on the Day Board, and the office's morning list with its review.
- The privacy page's words.
- An amount decided here reaches an invoice with the invoice job.
