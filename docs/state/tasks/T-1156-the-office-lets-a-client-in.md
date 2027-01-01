# T-1156: the office lets a client in to their event, and they get one letter

- Status: In progress
- No migration and no setting to change. API, shared types and web.
- Impact: 5. Effort: two days. Dependencies: [who may see an event](T-1155-who-may-see-an-event.md), the first of the two changes. They go
  live together, or directly one after the other.
- Source: goal 23 ([T-924](T-924-the-house-behind-the-room.md)): letting the client in to their event's page.

## What changes

The venue could let a client in to their event, and had no screen to do it on. A client who had accepted, signed and paid learned of
their event's page from nobody.

- **Two presses let a client in, and nothing is typed.** "The client's own page" on the event's own day names the client as the proposal
  or the enquiry does. The first press opens the form, filled in, with the letter as it will go. The second lets them in and sends it. An
  accepted proposal has a line that leads straight to that form.
- **They get one letter.** It says which event, which day, what is on the page, and which address opens it, and is signed by the
  colleague. Its button leads to their own event, also through making an account. Pressed twice, by two colleagues or after a lost answer,
  it is still one letter. One venue lets in 60 people in an hour at most.
- **The office reads how each person stands**: the letter is on its way, went, did not go and why, or nobody can tell; and once they have
  signed in for it, that they came. Where the letter can go again there is one press for it. Where it cannot, the page's address stands
  there for telling them another way.
- **A wrong address is put right in one step**: the wrong one is taken off as the right one is let in. A wrong name is put right on the
  list for as long as they have not come, and no letter goes for that. What is typed for one person waits while another's form is open.
- **Taking somebody off asks once**, by name, and says what ends and what stays theirs.
- **A second person**, a partner or a planner, is let in the same way, from the records or typed.
- **Whoever works at the venue and lets nobody in** reads who can open the page, by name alone.
- **A client signed in as somebody else** than the venue wrote to can change account there, and comes back to the same event. So can somebody signed in with an account they work with.

## Rules

- That somebody can open the page, and what is known of their letter, are two sentences. Nobody is called invited.
- The venue is never told whether an account with an address exists.
- The letter goes after the row is written. What is true as it goes decides: nobody who was taken off, and nobody of an event that was
  called off, is written to.
- The press says what it does, and promises a letter only where one goes with it.
- Refused after a press that nobody heard, the page says why, and that nobody can tell about the first until the list has been read.
- What the colleague read is what goes. Where the event's name or day has changed since, nobody is let in and the page shows the letter
  anew.
- The letter's link is the page's plain address and opens nothing by itself.
- The record of a letter goes with the person: at an erasure, in the 24-month pass, and with a deleted account.

[Client event access](../../engineering/event-client-access.md) has the letter and the panel in full.

## Going back

Nothing is stored that the release before does not know: the rows are the first change's, and a letter's record is one more line in
`email_sends`. Without this change nobody has a screen for letting in or taking off. Whoever is let in stays so, and the letters that
went still lead to the page. An erasure made by the release before does not find a letter's record by its row: it is found by the
recipient, by hand.

## Not in this change

- The privacy page does not name this list yet. Its sentence is the owner's to give, before the two changes go live.
- What becomes of an email address that takes no mail and says so only later: nobody tells the venue here, for any letter.
- The people who are let in to an event are not listed on their record in the People Book.
- Linking a client's own plan to an event is still refused.

## Checks

- On a real PostgreSQL: `event-invitations-postgres` (one row and one letter, however often and by whom it is pressed; the letter after
  the row only; taken off or called off meanwhile; sent again in other words; which of two addresses is waited for first; what the desk
  may offer), `event-participation-postgres` (also a name put right, and the most an hour takes, with two presses at the edge),
  `client-doors-postgres`, and the letter's record in `people-erasure-postgres`.
- Without one: `event-invitation-letter` (the words), `event-invitation-email`, `event-participation` (the shared shapes), `ClientPage`
  (every state, and what goes wrong while it is pressed), `client-page-css`, `ClientPageLine`, `EventDayOpsPage`, `ClientEventPage.invitations`.
- The journey `job-21-let-a-client-in`: from the accepted proposal to one letter, its link, a first sign-in, the client's own event and a
  request to the venue. It needs the whole product, so it runs with the other journeys. `journeys-seed` keeps every journey on a day of
  its own, or on one it shares on purpose.
