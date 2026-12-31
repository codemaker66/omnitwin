# T-1033: holds, moves and events agree

- Status: In review.
- Impact: 5. Effort: three days. Dependencies: T-1031 (live). No database change.
- Source: what T-1031 left open, and a review of the Diary's server, each point read again on the code of 24 December 2026.

## What it does

**A hold that moves**

- **The holds behind it move up, and the option it brings is free where it goes.** A 1st option moved to another evening left
  a 2nd option with nobody ahead of it, and stood level with the 1st option already there. The holds that stood behind it now
  move up as they do when a hold is released, and the owner of the new 1st option is told; the option of
  nobody ahead of it or beside it changes. Where the option it brings is taken, the move is refused with who has it and which
  is the next free one, and nothing is saved.
- **A change of option is judged the same way.** A hold given a later option lets the ones behind it move up. One raised to an
  option another hold has is refused.
- **A joint hold is judged like any other where it goes.** Its mark is for the hold it stands beside. It shares another place
  only when it is marked joint in the same save, and one put back to interest only loses its mark.
- **Two holds swap places in one save**: give the 1st option 2nd place, and the one that was 2nd is 1st. Changing both by hand, one
  after the other, still ends the same.
- **Undo puts a hold back where it stood.** Moved straight back within two minutes, by anybody who may move it, it has its
  option again, and those that had moved up go down again. Two that share the place then have the joint mark on one of them
  at least, and one that stands alone has none. Whoever
  was told that theirs was now the 1st option is told that it is no longer. When Undo does not do this is said under Open.
- **A hold nobody shares a place with any more is not called joint**, whichever of the two was marked, and whether the other was
  released, moved or confirmed. The mark stays while two still share, and does not come back with a cancelled hold that is put
  back where nobody has its option, nor with an Undo after the other has gone.
- **An administrator's step closes the room's holds up as any other ending does**: a hold cancelled, put back to interest only
  or made a house block. Putting one back to interest only used to fail on the server.
- A cancelled hold that is put back takes its own option when that is free, and the next free one when it is not.

**A confirmed booking that goes**

- The owner of the 1st option under it is told that the date is free to offer. They had been told there was nothing to offer
  the client yet, and nobody told them when that changed. Nothing is said while another confirmed booking still stands there.

**A decision date**

- A hold cannot be decided after it starts: refused when it is made, made from an enquiry, made provisional or edited, and
  when it is moved to before its decision date. Both moments are named, by the venue's clock. A hold stored so from before
  can still be edited in every other way.

**An event with nothing left on the Diary**

- An event that gives its last booking to another event ends: cancelled when it had been confirmed, lost when not. It stayed
  confirmed, with its plan in the room. A booking given back to it makes it live again.

**What the calendar warns of**

- A booking on a day the venue has closed the room, and an event's plan on a closed day, over another client's booking or
  over another confirmed event's plan.

**A client's proposed time**

- Two first proposals by one person at the same moment are one hold. They were two.
- A proposal and a hold made in the office at the same moment never have the same option.
- A proposed time that moves leaves its old place to the holds behind it, and goes behind those already where it goes.

**The live line**

- The Diary asked the database every 20 seconds who may still listen, for as long as a page was open. It asks when somebody
  is taken off a team or their account ends, which is also sooner, and otherwise once an hour.
- A message to the Diary or to a venue conversation that breaks on the server is logged and reported there, by its ids and never
  its words. It was answered as failed, and nobody else was told.

**Smaller**

- Reminders and notices say the day by the venue's own clock. For a venue in the United Kingdom nothing changes, and no
  reminder is sent twice.
- A web page the page check could not read is logged with the site's name and why.

## How it is built

- `services/hold-ladder.ts` closes a room's holds up behind one that went, judges the option one brings, and tells the owners.
  Every writer locks in one order, which [the Diary's note](../../engineering/diary.md) sets out.
- `services/hold-undo.ts` keeps in the API's memory how the holds stood round one that was moved, by their ids and without a
  name. It counts for two minutes, and is compared with what is stored before anything is put back.
- The rule for a decision date is in `packages/types/src/booking.ts`, so a new hold is refused at the field before it is sent. The
  rule for one that is stored is `services/decision-date.ts`.
- The new warnings use a type the page already knows (`hold_overlap`): a page that was opened before a release refuses a whole
  calendar over a type it has not read before.
- `ws/diary-access.ts` keeps whom to ask about, and asks again when the database could not answer.

A page opened before this change works on the new API as it did, except that three things it could do are refused: a hold moved
or raised to an option another has, a decision date after the start, and a hold moved to before its decision date. In the
drawer it shows the server's words. For a booking carried on the board it says only that the move could not be saved, and puts
the booking back.

## Open

- **The board does not say why a carried hold was refused**, only that the move could not be saved.
- **Undo of a contested move works for two minutes.** Later, or when somebody has since changed that hold's option or one it had
  moved up, or has taken a place it would give back, or when the API has started again meanwhile (every release starts it
  again), the move back is judged like any other. Where another hold has its option by then it stays where it was put, and the
  board says only that the move could not be saved. A new hold made meanwhile with the option the Diary suggests takes such a
  place.
- **On a day with a hold for the whole day, a 2nd option can stay 2nd with nobody ahead of it.** That hold ties the morning and
  the evening into one ladder. When the morning's 1st option goes and the evening still has one, the morning's 2nd does not
  move up and its owner is not told. The same was so before for a hold that is released.
- **A hold already marked joint takes two saves to share an option somewhere else.** The drawer sends the mark only when its box
  is changed, so the move alone is judged like any other: move it with a free option, then give it the shared one and the mark.
- When a 1st option is confirmed, the 2nd stays 2nd, as its client was told. If that booking then goes, nobody is 1st, and only a
  1st option's owner is told that the date is free. Releasing a hold still numbers the whole evening from 1, as before: when the
  3rd is released while the 2nd is first in line, the 2nd becomes 1st, and is told so as if the one that went had been ahead of it.
- An event with nothing on the Diary can still be given any status by hand.
- A change prepared for a decision does not foresee that its option is taken, or its decision date passed: it is refused when it
  is carried out, in the same words.
- The live line of a layout still asks the database every 20 seconds.
- An account changed by hand in the database is noticed within the hour, not at once.
- The Diary's page still reads and writes times in the United Kingdom's zone.
