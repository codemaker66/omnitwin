# T-1093: the desks' last small points

- Status: In review
- In the pull request that adds this file. No database change.
- Impact: 2. Effort: half a day. Dependencies: T-1074, T-1063, T-1033 and T-1079, all live.
- Source: what the readings of those three changes left for a later one, taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)).

## What went wrong

- **A rate saved twice after an answer that was lost.** The first save had been stored. The second, with a better price,
  was refused with "This rate was changed elsewhere": it had been changed by the same person, here.
- **A rate that a colleague had changed to go by guest numbers.** The form in the venue's panel kept the price typed there in
  a box that could no longer be changed, and the next press sent it over the guest bands.
- **"Coming up" on the Clients desk** asked for the new day's list once, at midnight. When that one read failed, or reached a
  server whose clock was a moment behind, last night's events stood there until the next midnight.
- **A supplier's form that asks to be finished first** put the keyboard on Save. The same Enter pressed again, or held down,
  saved what was half written. It said "Save" of a form whose button says "Add", and hid why the form was not saved yet.
- **Two changes in the Diary that waited for each other.** The database ends one of them. That person was told that the
  server had failed, although the change could simply go again.
- **An event's hours that had come to differ from its bookings** could not be put right one end at a time: the end that was
  not given was held against the Diary too. No page of ours sends one end alone.

## What changes

- **A person's own save is known again.** The Pricing desk and the venue's panel remember what they sent of a rate without
  an answer. When that, and nothing else, stands in the way of the next save, the save goes once more over it. One field
  that is not theirs, and it is a colleague's change, said as before.
- **The venue's panel looks after a lost answer.** It reads the rates again and says which it was: saved, not saved, or that
  nobody can tell. What was typed stays in the form unless it was saved.
- **Nothing typed goes over guest bands.** The form takes the colleague's price and way of charging, and says what is left
  out.
- **A form that was left is not said to hold the words.** The notice says what happened to the rate and to open it again. On
  the Pricing desk it no longer speaks of a version shown beside.
- **"Coming up" asks again each minute** until a list without last night's events has come. A slow answer is waited for.
- **The keyboard goes to the sentence** that says a supplier's form has to be finished first, so the same Enter pressed again
  saves nothing. The sentence names the form's own button, and stands behind the reason the form is not saved, not in its place.
- **A change of a booking ended to break a deadlock goes again**, three times at most, and compares anew with what was seen. If
  it is ended each time, it is refused as a booking that changed, as a step of a booking is at once. A new booking is answered "Someone else changed this at the same
  moment. Please try again."
- **An event's start and end are each judged where they are given.** An end that the Diary contradicts is refused as before.

## Proof

- `AdminPanel.test.tsx`, `PricingKeptWords.test.tsx`, `pricing-desk-format.test.ts`: a lost answer with the rate stored, not
  stored, gone and not read; the next save over one's own, over a colleague's, and over both at once; guest bands under a
  price typed, and under a way of charging as well; the form left before the answer.
- `ClientsDesk.test.tsx`: a read that fails at midnight, a server that is a moment behind, and an answer that takes minutes.
- `DayBoardSuppliers.test.tsx`: where the keyboard goes, and what the two forms say.
- `booking-mutations-postgres.test.ts`: a real deadlock on PostgreSQL between the change of a hold's time and another
  transaction, and a change ended each time it goes.
- `booking-event-bind-postgres.test.ts`: hours that differ put right one end at a time, and a wrong end refused beside a wrong
  one.
