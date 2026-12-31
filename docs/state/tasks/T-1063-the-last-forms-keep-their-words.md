# T-1063: the last staff forms keep what was typed, and Publish says what it knows

- Status: In review
- In the pull request that adds this file. No database change.
- Impact: 4. Effort: one day. Dependencies: none.
- Source: two findings of a reading of the web code on 24 December 2026, taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)).

## What went wrong

- **Publish on the rota.** When the answer to a press was lost, the page said "The week could not be published. Nothing has
  changed; try again." The week may have been published, and its people told. A manager who believed the page could go on
  changing a rota that people had already read.
- **Venue settings.** Opening another desk took everything typed with it, unasked. A save that failed after that was said to
  nobody.
- **A request typed on a Day Board slot.** Closing the slot, "Not now" and leaving the board took the words, and the key
  the request had been sent under. Written again after an answer that was lost, the same request could be made twice.
- **A supplier typed on the Day Board.** Leaving the board took the form. A Save that failed after that, or after a step to
  another day, was shown nowhere, or in the place of the other day's own refusals. A change refused because a colleague had
  been first closed the form and lost what was typed.

## What changes

- **A press of Publish with no answer is said to have none.** The page then reads the week again and says which it was: the
  shifts are published and their people told, they are still drafts and nobody has been told, or the week has changed since.
  A refusal that says nothing of the press before it does not settle that one. The button says "Publishing…" while it works,
  and what became of it reaches the person on another week or at another desk.
- **Venue settings keep what is typed** under the person and the venue until it is saved or let go. The form come back to
  takes what was stored meanwhile in the boxes nobody typed in, and asks about a box that both changed. A save that ends
  after the desk was left is told in a notice; one that failed stays until it is closed. Sign Out and a reload ask first.
- **A request on a slot is kept with its key** under the person and the booking. The slot's button then says "Go on with
  your request". Sent again as it is, it is never made twice; changed since, it is a second request and the page says so. A
  failure whose form is no longer on the page is said over the page, naming what was asked for and the room.
- **A supplier half written is kept** when the board is left, with a Save on its way. A failure is said where the person is.
  The board does not know the venue's own hours until they are read, and lets no form go before then. When the booking or the
  supplier has left the day after a Save with no answer, the page says that nobody can tell whether it went in, and where to
  look before it is done again.
- **Sign Out and a reload ask first** about both, and Sign Out names them. A request put away with "Not now" is asked about
  only while it is on its way or its answer is missing.
- **A supplier's change refused because they have changed keeps what was typed.** The form takes what changed elsewhere in
  the boxes nobody typed in and asks, box by box, where both changed. The next Save goes from the newer copy, and "Not saved
  yet" is said only until it is pressed. When the earlier Save turns out to have gone in after all, the form closes and says
  so under the supplier's row, and names no colleague.
- **Words typed in a supplier's form while its Save is on its way stay** when that Save succeeds, and are said to be unsaved.
  A supplier just added goes on as a change of that supplier. The same holds when an add whose answer was lost is put right
  and pressed again: the server answers with the supplier the first press made, and the correction is no longer dropped.
- **No supplier form opens over another that is written in.** The panel says to finish that one first, or to wait for its
  answer. It does not say whether that one is saved, as after a Save with no answer nobody can tell. While that form's
  supplier is still to be read, the line beside "Add a supplier" says whose change is kept and when its form opens.
- **A notice says that words are kept only while they are**, and after a Save with no answer a refusal that says nothing of
  it says that the one before may have been saved.
- **A request changed while it was on its way**, with its form closed since, is said over the page to have gone as it stood.
  It is named as the house has it, also when the first send had no answer and the form was changed before the second.
- **A request sent again after its booking changed rooms** says which room the house has it for. It stays with the room it
  was first sent for, so the page says that, and to ask again if it is needed in the new one.
- **A Save that was answered is never said to have had no answer.** When the booking or the supplier leaves the day after
  one, with more typed since, the page says that the change was saved and what was typed after it was not.
- **A Save whose answer reached the page and could not be read says to save again**, not to reload: a reload would lose
  what is typed, and saved again it goes in once.

All of this is the open page's memory. Closing the browser, or a reload the person agrees to, still loses it.

## Proof

- `rota-publish.test.ts`, `RotaView.test.tsx`: an answer that is lost, refused, late, for another week and for a desk that
  was left; the week read again with every shift published, none, some, or gone.
- `venue-settings-form.test.ts`, `VenueSettings.test.tsx`, `desk-words.test.ts`: the desk left and come back to, before and
  after a save ends, stored or not, with a colleague's change in between.
- `slot-asks.test.ts`, `SlotRequests.test.tsx`: the slot closed, put away and left, with the answer before and after; the
  request named as the house has it, with the room it was first sent for; what Sign Out names.
- `supplier-draft.test.ts`, `DayBoardSuppliers.test.tsx`, `use-supplier-arrivals.test.tsx`: the board left and come back to,
  another day shown, a change refused, a Save that had gone in although its answer was lost, words typed while a Save was on
  its way, a second form asked for over the first, also before the first one's supplier is read, and an add answered with
  an earlier one.
- `DayBoardPage.test.tsx`: the board come back to before the venue's night hours are read, with a supplier due and a booking
  beginning after midnight.

## Open

- A rota desk left while a week is being published, and come back to before the answer, does not know that the press is
  still out. A second press then is refused by the server and publishes nothing twice.
- A request kept for a booking that leaves the board stays in the page's memory with nothing on screen to reach it.
- A request that was typed and put away cannot be thrown away: its slot offers "Go on with your request" until it is sent or
  the page is loaded again.
- On a connection that is dead without the browser noticing, a form stays "being saved" for as long as the browser waits.
- The question about a box that both changed takes the keyboard when it comes, also from somebody who has gone back to
  typing in the form meanwhile.
