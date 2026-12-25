# T-1079: an event's numbers are given once, and go where a copy of them is kept

- Status: In review, in the pull request that adds this file. No database change: the three columns have stood empty since the
  event's own table was made ready for them.
- Impact: 4. Effort: one day. Dependencies: T-1074, which holds an event's hours to its bookings in the same function.
- Source: the venue office's job "update final numbers everywhere", taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)).

## What was wrong

- A venue asks for final numbers a week or two before the day. One new number then had to be typed on the event, the deal, the
  client's enquiry and each part of the day, and whichever was forgotten went on saying the old one.
- The number the client guarantees and the number the room is laid for had columns that nothing wrote and nothing read. They
  lived in emails and in the notes.
- Two people who set different numbers at once: the second replaced the first unseen.

## What changed

- `PATCH /events/:id` takes three numbers: guaranteed, expected and set for. The guest count every desk shows and the expected
  number are one number under two names, and a body in which they differ is refused.
- A new expected number goes in the same transaction to the event's open deal, its open enquiries and the parts of the day that
  held the event's earlier number. A part of the day with a number of its own keeps it. A deal or an enquiry that is closed keeps
  the number it closed with.
- What was sent or approved is not rewritten. `GET /events/:id/numbers`, for the people who may change them, says what will follow
  a new number and what keeps its own: sent proposals and approved layouts, each with the number it holds.
- A change may say what its page showed of the numbers it sets (`seen`). One that a colleague has changed since is refused with
  409 `EVENT_NUMBERS_CHANGED_SINCE_SEEN` and all three as they stand, and nothing is written. The same number set by both is no
  quarrel.
- A change to any of the three goes on the floor's list to acknowledge, in words that name what took the same number and what a
  copy said when it was another. The same press again writes nothing and asks nobody again.
- An event is now held `FOR NO KEY UPDATE` while it is changed, as every other writer holds it, after its enquiries and its deal.
- A guest count stops at 10,000, as an enquiry's does.

Described in [the bind](../../engineering/the-bind.md#the-events-numbers).

## Held by

- `event-numbers.test.ts` in the shared types; `floor-change-words.test.ts` for what the floor reads.
- On PostgreSQL, `event-mutations-postgres` ("an event's numbers in one write"): what follows and what does not, two people at
  once, a deal closed and an enquiry moved or deleted while the change waits, the same press twice, and that a booking being
  written onto the event is not waited for.

## Good to know

- A number that is carried counts as a change of the enquiry and the deal, so it moves the day from which the 24 months are
  counted. The venue is in touch with the client then.
- An enquiry or a deal linked to the event just after the change has read them keeps the number it came with, and so does a part
  of the day added at that moment with the old one. The next change brings the first two along; the reading shows the third.

## Going back

A revert of this change alone, at any time. What it stores stands in columns that the older version passes over: it goes on showing
the guest count, which is the expected number, and neither shows nor changes the other two.

## Open

- No page asks for the three numbers yet. The desks and the event's own page come next, saying before a Save what will follow and
  who will be asked.
- The event sheet and the handoff pack still read the guest count alone. Each reads its own of the three next. (Prices and
  proposals read theirs since [T-1085](T-1085-a-price-goes-by-the-number-guaranteed.md).)
- Each department's own acknowledgement, and a day by which the client has to say.
