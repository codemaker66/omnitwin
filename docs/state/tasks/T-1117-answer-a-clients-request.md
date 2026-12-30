# T-1117: answer a client's request in one place

- Status: In progress
- No table, no migration and no setting to change.
- Impact: 4. Effort: three days. Dependencies: [T-943](T-943-payments-the-venue-took-itself.md), whose line of what waits on
  the first screen this one adds to.
- Source: job 18 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): answer a
  client's request.

## What changes

A client asks the house for something on their event page: ten more chairs, the sound, the room temperature. The office had no
way to it from the first screen after signing in, and answering in words took six presses in two places. A notice opened the
Day Board and left the reader to find the request. The client could not write back.

- **The first screen says how many requests wait**, and the line opens the first of them on the Day Board with the cursor in
  its answer. The number is the requests at the reader's own venue that nobody has, and those handed to the reader by name, on
  any day. Where none waits, or it is not known, there is no line; somebody who may not answer requests never has it.
- **The bell, an alert on a phone and the email about one that waits too long** open the request they are about. One that was
  finished meanwhile opens its booking and says so.
- **The answer goes with how it finished, in one press.** The words are written on the request's own card, and Done, Could
  not, Not needed or Done another way sends them. The field says who will read it before anything is written: the client,
  anyone else linked to the event and the venue's team; or the team and Venviewer's administrators alone. It goes by the
  request's conversation, not by who asked. It comes when somebody turns to the field, and stays. Once there are words, Done is
  the card's leading button. Where the client who asked can no longer open the event's page, the card says so and asks the team
  to ring or write to them.
- **An answer that did not go is said, with its words, and in one place**: on the request's own card where that is on the
  page; otherwise at the top of its slot, in the board's list, or above the rooms while another slot stands in the list's
  place. That is so when the answer is refused at once, when one that waited on the device is refused later, and when a
  colleague finished the request first. It is said also to a writer who had closed the slot or left the board, and it stays
  until it is put away with OK or the request is answered again from its card. It lives as long as the page does: a reload
  and Sign Out ask first while it, or a card, holds words that were not sent.
- **What was written about a request stands on its card**, above the field that answers it.
- **The client's event page says "the venue" throughout.** The place where the client writes is called "Questions for the venue"
  until the event's day, and "Requests" from that day on, by the venue's own clock, also on a page that stays open past midnight.
- **The client can write back** under each of their own requests, and whoever has it is told on the devices where they have
  switched alerts on.
- **What a client writes is heard when nobody has the request in hand**: when it is finished, or whoever had it has left the
  team. The bell rings for everyone it was asked of, the first screen and the Day Board quote the words and name the request,
  and it waits there until somebody of the venue has opened or answered it. The request takes no step by itself: its card
  offers Seen and Reopen. Messages that follow close on one another ring once.
- **What a client writes as they reopen a request is a message of theirs**, in the request's conversation and on its card. The
  step itself says only who took it.
- **An alert on a phone or a computer never shows what a client wrote**, as it can stand on a locked screen. It says who wrote or
  asked again and about which request, and opens the page where the words are. The bell and the first screen quote them.
- **The rooms on the Day Board keep their place.** They are drawn once the first answer about the requests is there, or two
  seconds after the day; an answer that comes later has a place kept for it above them. Nothing that comes in moves the board
  while somebody is pressing on it.
- **On a phone the line at the top leaves with the page while the card of its request is open**, so that it does not cover it.
- **What a client asks for by phone is written down for them on the slot.** It is the client's own request, in their own
  conversation, and the card and their page both say "Asked by phone, written down by" and the name of who wrote it.
- **Job 18 is walked** ([the journeys](T-940-the-journeys.md)): the office from the Enquiries desk and a hallkeeper from the
  Day Board, each read back as the client.

## Rules

- Words for the team and words for the client never share a field. The form for a client's phone request is not the form for
  the team's own ask; each says who reads it, and one that was put away comes back behind its own button.
- A request can be written down only for a client whose account is linked to the booking's event. With several, the writer
  chooses; with none, it can go to the team instead, on a press.
- Who asked and who wrote it down are kept apart: the request carries the client, and its first step of history and the opening
  words of its conversation carry the member of staff.
- Writing under a finished request does not open it again, and the page says so. Asking for it again is its own press.
- Opened means that somebody who is not the event's client read the message or a later one, or wrote after it. There is no tick
  of its own for it, so the board and the conversation cannot disagree. What the client wrote before it was finished does not
  wait.
- The wall says that a client wrote, and under which request; never who, nor in which words.
- A step on a request is taken only on a device that keeps it when the page has gone, as a task's status and an issue are.
  Elsewhere the board refuses the press and says so.
- The board on a wall shows no reply field and none of these words, also when the page was the office's before.
- Each press waits for its own answer: until it comes, its card says "Sending…" to whoever pressed, and nothing says that it
  was not sent. A press that nobody answers for 25 seconds is treated as one made with no connection.
- Where the device can keep it, an answer that may have been sent is kept with its key, and the board sends it again by itself
  as the same answer, so it counts once. Where the device cannot keep it, the board says that nobody can tell whether it was
  sent, and gives the words back.

## What a client may write, and what is kept of it

- **How long.** What a request says is at most 500 characters, and the number asked for at most 999. A message under it is at
  most 2,000 characters. What the team writes with how it finished is at most 500.
- **How many.** There is no limit of its own on requests or messages. They count with everything else one signed-in person
  asks of the service, which answers 100 calls a minute.
- **Who gets it.** The venue of the event and no other: its team, anyone else linked to the event, and Venviewer's
  administrators. An alert on a phone or a computer carries none of a client's words, and at most 140 characters of what the
  venue's team writes.
- **How long it is kept.** With the event's records. Nothing takes a request or its conversation away by a date of its own.
- **An erasure** rewrites what a request, its history, its conversation and its notices say: the client's name leaves the
  words. The name it looks for comes from the People Book and from their enquiries. Where a client asked for something, took a
  step of a request or wrote a message, the name beside it becomes "Erased".

## Going back

Nothing new is stored in a new place, so an older version reads all of it. In an older version, a request that was written down
for a client reads as the client's own, and the opening words of its conversation still say that it was asked by phone.

## Proof

- On a real database: `requests-postgres.test.ts`, `requests-living-postgres.test.ts`, `requests-client-words-postgres.test.ts`,
  `requests-reach-postgres.test.ts`, `push-postgres.test.ts`, and for an erasure `people-erasure-postgres.test.ts`.
- `request-address.test.ts`, `requests.test.ts` (types), `requests-routes.test.ts`, `EnquiriesRequestsLine.test.tsx`,
  `DashboardPage.deposits-link.test.tsx`, `DayBoardRequestAddress.test.tsx`, `DayBoardRequests.test.tsx`,
  `SlotRequests.test.tsx`, `slot-asks.test.ts`, `slot-requests-contrast.test.ts`, `ClientRequests.test.tsx`,
  `ClientRequests.the-venue.test.tsx`,
  `use-event-conversation.test.tsx`, `DayBoardRoomsInPlace.test.tsx`.
- In a browser: the journey of job 18 (the office and a hallkeeper), and `day-board-rooms-in-place.spec.ts`. That one presses a
  slot as soon as it can be pressed while the requests' answer is held back up to six seconds, writes down where the slot stood
  all along, and opens a request from the first screen on two small phones.

## Open

- A client is told on their event page, and by nothing else: no email goes out when a request is answered or finished.
- How a client gets to their event page, by an invitation, is a task of its own.
- A client with no account on the event cannot have a request written down for them; it goes to the team.
