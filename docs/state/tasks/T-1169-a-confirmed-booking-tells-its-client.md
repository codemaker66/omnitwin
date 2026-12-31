# T-1169: a confirmed booking tells its client, and settles its enquiry

- Status: In progress.
- Impact: 5. Effort: medium. Dependencies: T-1025, T-1116, T-1167. No migration and no setting.
- Source: a client's and a venue's whole path, walked from start to end on the made-up venue.

## What was wrong

- A booking confirmed in the Diary told its client nothing. They had accepted the proposal, and heard no more.
- Their enquiry stayed *New*, with *Start review* as its filled button and *Create opportunity* beside it, though the deal was won and the
  room was booked.

## What it does now

- **The client gets one letter: "You are booked: the Grand Hall, Saturday 18 September 2027".** It names every room that is confirmed for
  them, with its day and hours, and asks them to reply if anything is not as they expect. It names no price and no condition.
- **The page of their proposal says it too**: "You are booked: the Grand Hall, Saturday 18 September 2027, 12 noon to midnight.", above the
  proposal and in the letter's words. It is read from the Diary each time, so it stands whether or not the letter went, says the new day once
  the booking is moved, and is gone once it is called off or over. Two rooms are both named. The preview says it as the page does. It is no
  part of the proposal: the version, its fingerprint and what is printed stay as they were sent.
- **Where nobody had decided the enquiry, the confirmation approves it**, and the letter is the approval's own: never two. Where it had been
  approved before, the news that they are booked goes as a letter of its own, once for a booking.
- **It is said before the press.** Beside *Confirm it*, in the Diary's drawer and on the first screen: "Confirming emails Isla Brannan, at
  isla@example.test, that they are booked, and approves their enquiry." Where nobody is emailed it says so and why: no enquiry, no address
  (with the number to ring), declined, withdrawn, confirmed before, a day that has gone. The same at a venue with no rule for confirming.
- **Nobody is emailed by a press that did not say so first.** A press carries what was said beside it: whose enquiry, which address, and
  whether it approves the enquiry (`tellClient`). Where confirming it would do anything else by now, it is refused, nothing is saved, and the
  page says no more what it said before, and reads it again. An enquiry approved by somebody else meanwhile is no reason to refuse. While it is
  being read the button waits, and says so, with a reason written too; where it could not be read the page says that nobody is emailed. The
  planner's own ribbon says nothing of a letter, so it sends none.
- **What became of it is seen**: under the booking in its drawer ("… went at 09:12.", "… did not go."), and at the enquiry, where one that did
  not go is sent again. A booking confirmed without a letter says so: that approving the enquiry emails them, where it is still open, and
  otherwise that nobody was emailed, and why.
- The line that closes the drawer after the press begins "Confirmed:" and the booking's name. It repeated the button's "Confirm it:" before.
- **Called off since, it is not said any more.** The enquiry says that they were told they are booked and have no confirmed booking to come, the
  letter that had not gone is not sent, and no ordinary approval goes in its place.
- **The first screen follows the press at once**: the counts, the list and an enquiry that stands open beside it are read again as soon as
  the booking is confirmed, and do not go on saying that the enquiry waits.
- **The enquiry says "Approved, and booked: the Grand Hall on Sat 18 Sept 2027."**, and its approval, pressed after the booking was
  confirmed, says and sends the same letter.
- An enquiry shows the bookings of its event that were made from no enquiry too, as the letter does, where they can only be its own: of two
  open enquiries at one event neither is told, or shown, a booking that names neither. Once one of them was told of it, it stays theirs,
  whoever writes in to that event afterwards, until they are declined or withdraw.
- Before an approval, while the Diary is not read, the page says that the email may be either: which one goes depends on what is confirmed
  when it goes.

## How

- `services/booked-client.ts` holds the one answer to who hears of it and whether it settles anything (`judge`): the page is told it
  (`client` in a booking's readiness and in *Ready to confirm*), and the confirmation acts on it (`settleWithBooking`).
- The letter is written down as one to send in the confirming transaction, under the approval's key or `enquiry-booked:<enquiry>:<booking>`,
  and sent after it. One that never began is seen as not gone. An approval still on its way when a booking is confirmed stands back for the
  booking's letter, which says all of it.
- `services/booked-email.tsx` draws it; `services/booked-letter.ts` says which bookings it speaks of (`bookingOfEnquiry`), and whose
  a booking stays once they were told of it (`toldOf`), read from the letter and from the two histories: nothing new is stored.
- `services/client-booked.ts` reads the line on the page by `confirmedRooms`, the letter's own rule: nothing is said for a proposal of no
  enquiry, where nobody can say whose a booking is, or of a booking for another event. The answer leaves `booked` out where that is nothing.
- `occasionSaid` (`@omnitwin/types`) says the occasion after "your": the venue's own words in lower case, "event" where nobody said which.
- A booking that is made as confirmed at once tells nobody and settles nothing: no page could say so before the press.
- An API from before this leaves `client` out and drops `tellClient`; the page then says nothing of a letter.

## Checks

- On a throwaway PostgreSQL: `booked-client-postgres.test.ts` (41 cases: who is told, who is not, one letter, a press that said something
  else, two clients at one event, called off, moved, approved in between), and 19 suites beside it, among them the confirm rule, the Diary's
  writes, replies, an enquiry's bookings, erasing a person and the test venue. `window-proposals` needs a setting of its own and was not run.
- Page tests: `client-told`, the drawer before and after the press, *Ready to confirm*, the desk's list after a confirmation, the reply panel
  and every page test that reaches a changed file.
- In Chromium with made-up answers: `button-action-audit`, `proposal-share-link` and `accessibility-route-audit`.
- Walked in a browser on the whole product with a made-up venue, at 390 and 1440 wide, together with T-1167: a call logged, a hold, the proposal
  by email, acceptance, a signature, two people confirming at one moment, her one letter, and her page and the enquiry after it.
- Not checked: the letter in a real mail program, and anything on the live site.
