# T-1040: a page speaks of the reader's own venue and device

- Status: In review
- In the pull request that adds this file. No database change.
- Impact: 3. Effort: one day. Dependencies: none.
- Source: fifteen findings of the December 2026 review, taken by goal 23 ([T-924](T-924-the-house-behind-the-room.md)).

## What went wrong, and what changes

- **Dates of a remembered allergy note** were written by the device's clock, so a note agreed at half past midnight in Glasgow
  read as the day before on a phone further west. The API sends the venue's time zone with the note, and every date of it is
  the venue's day. The internal demonstration page reads its times by the hall's clock.
- **Alerts on this device:** a person who put the browser's question away without answering was told that alerts were blocked,
  and the button went. The button stays, and the page says that nothing was chosen.
- **Rooms of another venue:** a hallkeeper's sheet drew Trades Hall's own room pictures for any venue whose room had the same
  web name. They are drawn for Trades Hall alone.
- **The outline of a room** could be saved with walls that cross or with no floor inside it, though furniture is placed by
  that outline. Creating it or changing its shape is refused, on the page and by the API, with which walls cross. A room that
  is stored so already still opens, and can be renamed. An outline has 500 corners at most, because each wall is held against
  every other. This is the API's half of T-814 ([T-773's record](T-773-planner-reads-the-row.md)).
- **Photographs left out of an upload** went without a word when others were taken. Each reason is said once, with the
  first two names and how many others.
- **Who has seen a message:** "Delivered", "Seen" and "Noted" under one's own message changed only when somebody wrote. While
  one of your own messages is among its last twenty, an open conversation asks again every fifteen seconds, as long as the
  page is in view: also for a message that nobody has opened yet, and after the first colleague has noted it. One such read
  that fails says nothing; two in a row say that the conversation may be behind. Names stand in the order people read it.
- **Find answers for a day** from one reading for as long as it stands open. A day is read again after a minute, also
  while it stays on the screen, or at once when the Diary beneath it changes.
- **A supplier's question** could be added to while it was on its way, and what was added went when the question closed.
  The box holds still until the answer comes.
- **Follow-ups of an archived deal** were still listed, and counted, as today's work.
- **The keyboard in a dialog** could be sent to a field that a form holds while it saves, and so to nothing.
- **The reply assistant's guard** let three claims through: "The deposit is 25%", "We have reserved 17 June for you" and "The
  suite seats eight". It leaves a time to visit alone, whole dates included: "Shall I pencil in Tuesday 17 June for a visit?".
- **A budget below nothing** in a brief made the whole reading fail. It is held back with its reason, like any figure out of
  range.
- **One organisation written in capitals and not** was taken as two by the contract, and the server then kept the later line
  without a word. Such a list is refused now: each organisation can be listed once. A new person's record is
  brought up to date once, not once for each of their numbers.

## Proof

- On a real database: `remembered-dietary-notes-postgres.test.ts`, `crm-postgres.test.ts`, `people-routes-postgres.test.ts`,
  `conversations-postgres.test.ts`.
- `spaces.test.ts`, `structured-output-schemas.test.ts`, `space.test.ts`, `people.test.ts`, `ai-draft-commitments.test.ts`.
- `dietary-memory.test.ts`, `RememberedNotesPage.test.tsx`, `push-alerts.test.ts`, `PushAlertsToggle.test.tsx`,
  `use-focus-trap.test.tsx`, `HallkeeperWorkspace.test.tsx`, `PolygonEditor.test.tsx`, `AdminPanel.test.tsx`,
  `ActivityFlows.test.tsx`, `SlotConversation.test.tsx`, `FindPalette.day-read-again.test.tsx`, `SupplierPortalPage.test.tsx`.

## Open

- The card that a messaging app draws for a proposal's link names Trades Hall for every venue: it is written into the page
  before anybody opens it.
- The Diary, Find and the reply desk still read a day by one time zone, Europe/London, whichever venue is open.
- An outline whose walls touch without crossing is let through, for a hall round a courtyard is drawn so.
- What became of a message older than the last twenty of its conversation is read when the conversation is next opened.
