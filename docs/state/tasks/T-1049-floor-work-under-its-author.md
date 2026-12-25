# T-1049: work done on the floor is recorded under the person who did it

- Status: In review
- In the pull request that adds this file. Web only: no server, database, route or setting changes.
- Impact: 4. Effort: large. Dependencies: T-930 (`lib/event-day-kept.ts`), T-1001 (`lib/device-answer.ts`), T-1022
  (what became of a press).
- Source: the point that T-1022 left open about a shared tablet, and faults on the project's own list, each read again on
  the current code.

A tablet on the floor belongs to the house. Elaine marks the doors open with no connection, puts it down, and Graham signs in.

## What went wrong

- What waited on the tablet was sent by whoever signed in next, and the record named them: "Doors open", a check on the
  setup sheet, a task's status and an issue. A fact about a room kept no author on the tablet at all.
- A colleague's waiting check or fact was drawn as done, and counted, for the person who had not made it.
- A check cleared with no connection could take away, hours later, a check that a colleague had made since.
- A room fact that the server refused for good left the tablet without a word.
- A page of the hall's Wi-Fi that answers in place of the server counted as "recorded", and the fact or the step on a request
  went.

## The rule

What waits on a device is sent only while the person who did it is the one signed in (`lib/kept-work.ts`). It is asked again
before every send, whether or not anybody pressed, and again when an answer is in. Nobody signed in, or a sign-in still being
checked, sends nothing.

- **It is never silent.** Where the work belongs (the event-day board, the slot on the Day Board, the setup sheet) the person
  signed in reads whose it is, what it says, when it was done and that it is sent when that person signs in there. They can do
  the same thing themselves, and once the board or the sheet says the same, the waiting one goes without a word. An issue can
  be logged under their own name from the words that wait; once the server has it, also when its answer could not be read, the
  author is told who did it.
- **It is not drawn as done** for anybody but its author, and "pending sync" counts only what the person signed in can send.
  While any of that waits and the device is online, the event-day board tries it again every 30 seconds. A colleague's is not tried.
- **Nobody's name with it**, from a page of before names were kept: it goes under the reader's name, or away, on a press alone.
- **Another venue** is told only that work of another venue waits, never whose or what. Work from before a row kept its venue is
  told only where its own event or sheet is open.
- **More than a day old**, a colleague's work can be taken off the tablet by anybody of that venue's floor. The question names
  whose it is and what.
- **Two people on one task or one row.** The tablet holds one change for each. When a colleague's says something else, the older
  one is not lost: it is set aside and named to its author, "was not sent, because Graham changed it on this tablet first". A
  press never carries the keys of a colleague's, so the server does not take it for a later word of the same person.
- **An old check is not sent by itself.** A check or a clearing more than twelve hours old is asked about on its sheet. A clearing
  is not sent over a check made after it: that is named to its author. Where the two times are within five minutes, the sheet
  asks. A new check keeps the time by the server's clock, and a clearing the very check it cleared.
- **Before signing out** the page says how many changes wait under that person's name and that they are sent when they sign in
  there again, and offers one more try (`components/auth/sign-out-kept-work.tsx`, `lib/send-kept-work.ts`). It never holds the
  sign-out up.

A room fact that is refused for good is set aside and named to the person who recorded it. An answer that is not the server's own
counts as no connection, for a fact and for a step on a request.

## Pages from before this change

The stores on the device, their names and their keys are as they were, and what is new in a row stands beside what is sent. Both
kinds of page read each other's rows. A page opened before the release still sends everything under whoever is signed in, for as
long as it stays open.

## Open

- Who recorded a check on the setup sheet, and when, is what the server sees: the person signed in and the moment it arrives. The
  time of the tap stays on the tablet.
- A clearing takes a check away whoever made it, and the server does not say which check it took. The sheet judges it by the last
  reading before it is sent.
- The record of who queued a change offline, checked by the server, is still open under T-803.
