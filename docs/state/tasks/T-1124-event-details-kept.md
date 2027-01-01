# T-1124: event details that were not saved are kept when the sign-in ends

- Status: Done, in #865. Live since 28 December 2026, 19:24 UTC.
- Impact: 5. Effort: medium. Dependencies: none. No migration, no setting and no new route.
- Source: the reading of the whole code from 24 to 26 December 2026, where it stood first. Seen happen on the code of 26 December before it was
  mended.

## What was wrong

When a sign-in ended while somebody was filling in the event details in the planner, everything they had typed since the last save was gone. The
sheet even said "No unsaved changes" beside the message that the session had expired. Signed in again and opened, it showed the old text. Two causes: the sheet
emptied its draft when the person became nobody, and the planner's page is put up afresh when a sign-in ends and when it comes back.

## What changes

- The page keeps what is typed and not saved, as the staff's desks already do for unsent words: in the page's memory only, nothing on the device,
  and for that person only. While nobody is signed in, the sheet shows neither the words nor a name.
- Signed out, the sheet says so, says that the words are kept while the page stays open, and offers "Sign in (opens a new tab)". It also says what loses
  them: signing in on this page, reloading it or closing it. The browser asks before a reload or a close for as long as the words wait, also with the sheet
  closed.
- A tab that slept while its person signed in again elsewhere looks once before it says that they are signed out. While it looks it says so; when that takes
  long, or can't be done, it says that too and offers "Try again". With no connection it says at once that it could not check, and looks again by itself when
  the connection is back.
- When the same person has signed in again in another tab and comes back, the page takes up that sign-in, opens the sheet and says "What you typed here
  before is back. It is not saved yet." Somebody else's sign-in is not taken up, and nothing is sent by itself.
- Somebody who signs in on this very page all the same, and answers the browser's question about leaving it with Cancel, has the words back too, the next
  time the page is come back to.
- The words come back together with the copy they were typed over, so the check against a colleague's save works as before.
- After a save that got no answer the sheet says "may not be saved". Where the answer came after all, it no longer says so.
- The sheet is a component of its own. The first letters typed and a save no longer have the whole planner drawn again (5 times before, now none).

## Left as it is, and known

- A tab that is closed or reloaded loses the words, and so does a phone that drops a tab out of sight. The sheet says so.
- "Use another account", on the access card and on the refusal screen outside the staff pages, does not name unsaved event details. The staff's and the
  client's Sign out do.
- The list of things taken off the sheet, each with its Undo, is not kept. The draft is.

## Checks

- 46 new cases: the sheet, the page put up afresh and left standing, the other tab, the question before a page is left. With the mend or a piece of it
  taken out, cases fail each time.
- All 78 test files that name what was changed.
- In a real browser on a computer's and a phone's width, with the sign-in service's own script and a stand-in for its server: signed out from another
  tab, somebody else's sign-in, a layout that would not load, a colleague who saved meanwhile, a sign-in server that could not be reached, no connection at
  all and its return, and a sign-in on the page itself with the leaving cancelled. On a computer's width also a sign-in that ends by itself.
- `scripts/check.sh` (lint, types and the tests related to the change) on one of GitHub's machines, green. Every other test and browser case: the pull
  request's own run.
- A reader who had not written it read the whole of it twice, ran it and used it in the browser.
- Not tried: a real account with the real sign-in service, Safari, Firefox and a real phone.
