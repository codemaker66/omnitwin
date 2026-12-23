# T-1003: what is typed at a desk stays until it is saved

- Status: In review
- In the pull request that adds this file. No database change.
- Impact: 4. Effort: 4 days. Dependencies: T-994 (the deal desk), T-966 (a move says what the person saw).
- Source: twenty-two findings of the December review on six desks: ten where something typed was lost, eight where a
  desk said something that was not so, four where the keyboard was left nowhere.

## What has changed

- **Words typed in the forms named here stay the person's until they are saved or let go by a press.** Closing a panel,
  opening another row, changing the week, a late answer or a fresh read each used to take a half-written form with them.
  Now a form keeps its words under the person, the form and the record (`dashboard/desk-words.ts`), a line on the desk
  names what is not saved yet and opens it again, the browser asks before a reload, and Sign Out asks once and names
  them all. The next person signed in never sees them. The forms: the rota (shifts, staff records, leave), enquiries
  (the note for a decision), prices and the competitor set (rates, venues, figures with their screenshot), stock
  (reservation decisions and requests), a client's setup review and billing record, and the drafted email for a hold
  that is now 1st option. The email has no line on a desk: it is found in its notification, under "Read the draft".
- **What is kept is what changed, not a copy of the form** (`record-changes.ts`). A colleague's newer value shows in
  every field the person left alone. Where both changed the same field, both are shown whole, and theirs is replaced
  only by a press made knowing it. For a rate this holds once the price list has been read again.
- **A save of one of them that nobody answered is called neither saved nor failed.** On the rota the shift's own week,
  read again, says whether it was added or the change was made. Until then it cannot be added a second time, whichever
  week is on screen, and the form says why. One just like it that may be another, a colleague's or an older one in a
  week that was not on screen, is not taken for it: the desk says that it is there, and to look before adding it again.
  A new shift that was added is opened as the shift it now is, never as a blank one to add again. An enquiry, and a
  client's setup, are read again and said as they stand. For a person, leave, a rate, a venue or a figure the desk says
  that nobody can tell, and where to look before doing it again.
- **An answer that comes late never takes the panel or the note that the person has turned to since.** Between the two
  forms of one staff record it does take the keyboard, to its message; what was typed stays. So does a note that was
  changed after its decision was sent, and what was typed on a shift opened again while it was being removed or
  cancelled. One that failed, or that nobody can tell of, is said by name above the desk or in a notice that stays. One
  that succeeded is said above the desk, or in a notice that passes; at Enquiries it may show only on the enquiry's row.
  A stock decision's end is shown at the stock desk when the person comes back to it. One enquiry's slow change no
  longer shows as saving on the next.
- **A desk left during a save and come back to knows of it.** A form still being saved, for a shift, a staff record,
  leave, a rate, a venue, a figure, or a client's setup review or billing record, is not listed there as not saved, nor
  sent a second time. When the answer comes, the desk on screen is told (`dashboard/left-save.ts`) and reads its own
  list again. The form held for a new shift or a new person, and any at Pricing, goes on to what was saved, and is never
  a blank one to add it again. The form for leave is empty again, with a line below it saying that the leave was
  recorded; another press of "Record" there records another.
- **Two administrators no longer overwrite each other's setup or billing record.** `PATCH
  /onboarding/projects/:projectId` and `PATCH /onboarding/entitlements/:entitlementId/provider-verification` take only
  what changed, with `seen`: what the page showed of those fields when Save was pressed. If one of them has been changed
  since, nothing is written and the answer is 409, with the record as it stands (`ONBOARDING_CHANGED_SINCE_SEEN`;
  `BILLING_RECORD_INCOMPLETE` where the two changes together would leave a verified provider without its references). A
  page that sends no `seen` is answered as before, and a new page asks an older API again without it.
- **On the rota:** a shift is headed, and cancelled, by the person and day on record, not by what is being typed over it.
  A change of note or function says that nobody is told of it, because nobody is. A person no longer on the rota is
  called that, not "Nobody".
- **On the enquiries desk** the list and its counts are read again when the desk is looked at after five minutes, and
  the open enquiry moves on with its row. A step taken with the plain button sends no note, so a note kept for it stays,
  and the desk says that it was not saved.
- **In stock** a hire is offered only where something is short, which is the only case the server takes.
- **The keyboard** goes back to where the person was when a panel closes, a rate is saved or Find is put away.

## Not in this change

- The words live in the page. Closing the browser, after its question, loses them.
- Adding a person, leave, a rate or a figure twice after a lost answer is warned of, not prevented. So is a shift whose
  own week, read again, holds one just like it that may be another.
- The reason for keeping a warning on a shift, while it is still being saved, is listed as not saved once the shift or
  the rota has been left, and can be sent again. One of the two is refused, as if somebody else had changed the shift,
  so it is kept once.
- A rate that a colleague has changed since the price list was last read is still replaced unseen, as before.
- Three forms at these desks still keep nothing when they are closed: a new client, "Give someone access" and "Record a
  reply". "Record a reply" also still says that nothing was changed when no answer came.
- A client email changed on one device, whose notification is then read on another, cannot be reached from a page that
  never listed that notification.
