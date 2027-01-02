# T-1165: small things from two walks through the product

- Status: In progress.
- Impact: 3. Effort: small. Dependencies: T-1025. No migration and no setting.
- Source: a client's and a venue's whole path, walked from start to end on the made-up venue, and two points that
  [T-1086](T-1086-boards-and-papers-say-what-is-so.md) had left open. Each was seen on the current code before it was mended.

## What changed

**Enquiries**
- A call written down as "Fatima Khan, wedding 12 June, wants an answer today" is no longer asked which of two days the event is on.
  A day counted from today that somebody wants an answer, a quote or a call on ("wants an answer today", "needs a quote tomorrow",
  "hopes to hear back on Friday") is not a day of the event. "Wants a dinner today for 30" still is.
- Under a reply on a phone, the line with the Diary's answer wraps on to a second line. It was cut off after a few words.

**A number of guests that nobody has given**
- An enquiry sent with a layout can hold 0 as its number. The desks for enquiries, deals, proposals and clients, and the lists beside
  the Diary, said "0 guests". They leave it out of a line, and a field says "Not given", or "To come" in a proposal.

**A room setup is made once**
- When no answer came to say whether a new setup was made, the page looked for it by its name before the next press, and could not
  tell it from an older one of that name. The page now gives the setup its id, and pressing again sends the same one: the API answers
  with the one it made, and never makes another. The words say so.

**The page for reviewing layouts**
- With a long name of a piece in the layout, the list was wider than its column and the name was cut off. The list keeps to its
  column, and the name wraps between words.

**A setup sheet that is open while its hours are changed**
- A sheet that is still the version in force, but whose hours were changed in the Diary since it was opened, says so, on the screen and
  on a print made from it, with "Read the sheet again". It learns that as it learns of a newer version: every two minutes, when the
  page is looked at again, and when the connection comes back.
- The sheet on the screen stays until the new one has come. When it cannot be read, the mark says why: no connection, or a sign-in that
  has run out.

**The event-day board**
- With no supplier on it, "Supplier arrivals" says "No supplier is on the Day Board for this event now." It said that no arrival had
  been captured, also after every supplier had been let go with the booking.

## Checks

- `guest-lead-tenancy-postgres` asked for a wedding on 12 June 2027, which falls out of "Upcoming" from 13 June 2027 on. Its wedding is
  now always 150 days away.
- On PostgreSQL: `reference-loadouts-postgres`, `reference-loadouts-private-postgres`, `client-file-postgres` and
  `client-search-postgres`. Without a database: `enquiry-sentence` and `reference-loadouts`.
- In the web app: `HallkeeperPage` and its seven files beside it, `EventDayOpsPage`, `LoadoutsView`, `loadouts-api`,
  `EnquiriesReplyFromHere`, `EnquiriesView`, `PipelineDesk`, `ProposalsDesk`, `ClientsDesk`, `ReviewsView`, `DiaryBoardPage`,
  `client-file-format`, `proposals-desk-format`, `board-copy`, and the new `guests-nobody-gave`, which holds a line of each desk to a
  number that nobody gave, to one guest and to many.
- Looked at in a browser, on a computer and on a phone: the setup sheet with changed hours, and when it cannot be read again; the
  letter with the Diary's line; the list of pieces with a long name.
