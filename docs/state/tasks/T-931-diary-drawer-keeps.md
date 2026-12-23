# T-931: the Diary's booking drawer keeps what was typed

- Status: In review.
- Impact: 2. Effort: two to three days. Dependencies: none.
- Source: a reading of the Diary's drawer, board and booking routes against the code on the default branch, two items
  read afterwards (the board's hold of a venue's reads when the server refuses them, and the Day view's drag across
  midnight).

## What has changed

- A next step in the booking drawer (Confirm, Extend, the step to provisional, every ending) waits while the form holds
  changes nobody saved. Nothing is sent; the drawer names the changed fields and asks for Save or Discard first. The
  line goes as soon as the form changes. `BookingDrawer.tsx`, `lib/drawer-form.ts`, `board-copy.ts`.
- A save made while an ending or the step to provisional is being asked keeps the drawer open over the booking as
  saved, with the question and what was typed in it, so the step can be taken from there. `BookingDrawer.tsx`,
  `DiaryBoardPage.tsx`.
- A booking's start and end, and a hold's option, decision date, next action and its date, emptied in the drawer, are
  said under the field and nothing is sent; before, Save left them out, kept the old value and said "Saved".
  `lib/drawer-form.ts`.
- The drawer's form is held from the press of Save, a new booking, a hold from an enquiry or any step until the answer.
  A failure gives the form back as it was sent, and focus goes back where it was unless the person has moved it.
  `BookingDrawer.tsx`.
- A viewing asked for again for the same enquiry, room and start is answered as booked only when it is the same
  viewing (end, host, title and note; the host's id compared without regard to case). Anything else is refused with
  409 `VIEWING_EXISTS` and the viewing as it stands; nothing changes. The drawer names the viewing that stands and
  stays open. `routes/bookings.ts` (viewing handler only), `api/diary.ts`, `BookingDrawer.tsx`, `board-copy.ts`.
- A save that lands closes only the drawer that sent it, not a drawer opened since. `DiaryBoardPage.tsx`.
- When the board's work stops being this account's at this venue (another venue, another account, or the server
  refusing the diary: see the refusal item below for what counts as one), the drawer and the changeover sheet close, a
  move's notice and its Undo go with the board's Undo history, a drag or a move waiting to be confirmed is cancelled,
  an enquiry waiting to open a drawer is dropped, and a drawer's save or refusal, or a move, landing afterwards is not
  applied. `DiaryBoardPage.tsx`.
- A hold reminder goes only about a hold still live with the decision date the pass read, and only to someone who
  still owns it: both are read again just before each reminder, and again before each retry after a mail provider
  failure it may recover from. `services/hold-reminders.ts`, `services/email.ts` (an optional check before a retry).
- A read of the venue's diary that the server refuses (the range on screen, or one read ahead, also one landing just
  after the refusal) drops everything read for the venue: the board, the ranges kept for a quick return and the rooms.
  A refusal is a 403 (the account may no longer read the venue's diary), and the board says why; or a 401 once nobody
  is signed in any more, and the person is then at the sign-in page. A read that fails on its way still keeps the board. `hooks/useCalendar.ts`,
  `DiaryBoardPage.tsx`, `board-copy.ts`.
- A read answered 401 while the person is still signed in is not a refusal. It is a passing one: the request went
  without a token because the sign-in provider could not be reached for a moment, or with one that expired on a slow
  connection or while the laptop slept. The board, the booking drawer and what was typed in it stay (a note, a reason,
  a new booking being written), and a save already on its way is still said when it lands. The person meets the line
  the board already had for a refresh that failed, "Couldn't refresh at ..." with Try again; the next refresh reads
  the range again. A read ahead answered 401 says nothing, as any read ahead that fails, and the week is read when it
  is visited. Before this item the branch counted every 401 as a refusal and closed the drawer; the default branch
  never did. The rule is the one `lib/event-kind-record.ts` keeps for its own writes. `hooks/useCalendar.ts`.
- The Day view counts the next and previous days' confirmed bookings, already read ahead, while a booking is dragged:
  an evening moved to 19:00 to 02:00 now meets a confirmed booking at 00:30 the next morning in the same room, on the
  night the clocks go back as on any other. The day shown decides for every booking it holds, drawn or not.
  `DiaryBoardPage.tsx`, `hooks/useCalendar.ts`.

Already repaired before this task, so unchanged here: the drawer's two-notes corners (a note typed while another
version arrives), repaired by #631.

## Checked

On GitHub's runners, on 22 December, joined with the default branch:

- Run 51048523331: all 69 new cases failed on the code before the change (62 in the web app, 7 in the API) and pass on it, with their
  whole files, ten and five times over beside three busy processes. 75 planted faults, all caught but the first of two guards
  that close the drawer at a refusal, where the second does the same in the same moment.
- Run 51053042841: the web app's whole suite passed. The API's found that a send stopped before a retry was recorded at a second
  place; it is recorded at the one place now.
- Run 51062108234, together with one other finished change: the mailer's and the reminders' 86 cases, five more planted faults, all
  caught, the Diary's cases, the types suite and lint passed, and the API's whole suite but for one case of the other change.
  The typecheck refused one unused value in a test of this change; it is named so now, and the API's typecheck passes.

What ran on this machine, each run logged:

- Failing first, on the unfixed code, with real assertion failures: the drawer's step-waits, form-held and viewing
  cases (16 of 17 failed; the one that passed guards the fix); the board page's own-drawer and venue cases (4 of 5
  failed; the one that passed guards the fix); the viewing case on PostgreSQL; the reminder owner-removed case on
  PostgreSQL; the board page's refused-read and past-midnight cases (4 of 4 failed).
- Passing after their fixes, on the default branch of 19 December: the whole drawer file, the whole board page file
  and the viewing cases on PostgreSQL.
- On 21 December, at the code as it then stood: the whole drawer file passed (110 of 110) and the whole board page
  file passed (116 of 116). The drawer's new cases for a save with a question open and for emptied fields, run on the
  drawer and form as they were before those fixes: 8 of 9 failed with assertion failures, the one passing being the
  guard "still closes with the save when no next step is being asked".
- On 22 December, with the default branch merged in, for the item on a 401 while the person is still signed in:
  - Failing first, on the calendar hook as it was before the item. The board page's block "keeps what was typed: a
    read answered 401 while the person is still signed in" with the refusal block: 5 failed (the drawer gone, the note
    gone, the new booking's drawer gone, the save that landed not said, no "Couldn't refresh" line) and 6 passed (a
    refresh answered 500, a 403, and the refusal block's four). The calendar hook's file: its 3 new cases failed and
    its other 25 passed.
  - With the item: the whole calendar hook's file passed (28 of 28) and the whole board page file passed (123 of
    123). eslint on the three files the item changed: clean.
  - One planted fault, by hand (a 401 counted as a refusal whoever is signed in): the same 5 board page cases failed
    and the same 6 passed; the file was put back, the tree was clean, and the 11 cases passed again.
  - The installed packages on this machine hold a build of the shared types package from before the default branch
    was merged in, so these runs do not stand in for the hosted run on the final code.
- Later on 22 December, cases for nine decisions the code made and no case held. No product code changed. Each case
  passed on the code as it stands, then failed on its own expectation with its one decision taken out by hand; the
  file was put back and checked after each.
  - The drawer: a changed event type, start, option, decision date or next action, each alone, holds a step back; the
    line saying a step waited goes when the form is changed again.
  - The board page: a drawer with an ending or the step to provisional still being asked in it stays open over its own
    save; a save refused, a move that lands and a move that fails after the venue changed are not said or read for; a
    second person of the same venue who signs in under the open page finds no drawer, typed note, notice or Undo of the
    first one's; an enquiry being dragged goes when the diary is refused.
  - The board page again, two repairs with their cases: when the board comes back to a venue a booking was moved in, the
    booking is drawn where the venue's own read has it, not where this person last put it, since a colleague may have
    moved it; and a changeover time that lands after the venue changed has the other venue's board read nothing for it.
    Each case failed before its repair.
  - The hold reminder: a hold given to somebody else between a failed send and its retry is not told to its old owner.
  - Whole files at that code: the board page 132 of 132 with the two repairs in, the drawer 116 of 116 (its first run since the default branch
    was merged in), the calendar hook 28 of 28, the hold reminder's unit file 29 of 29. eslint on those four test
    files: clean. A type check of those four files with everything they import, against this branch's own shared
    types: clean.

Not run on this machine, left to the pull request's CI:

- The whole web and api typechecks and the full suites.
- Every api case added or changed on 20 and 21 December, failing first and passing: the reminder cases on PostgreSQL,
  the host id case, the mailer's retry check. No PostgreSQL case ran on 22 December.
- Failing first for the board page's cases added on 21 December (the let-go cases, the linked enquiry after a venue
  change, the day shown when cancelled bookings are hidden), and for the calendar hook's cases added before
  22 December (the refusal block, the read ahead that lands just after a refusal).
- eslint on the other files changed before 22 December, and every planted fault but the ten above.

## Open

- Switching the drawer to another booking, a new booking or a changeover while it holds unsaved changes, or while its
  save is on its way, still replaces it, and what was typed in it is lost, as it is on the default branch today. It is
  left out of this change and is the next one: the switch waits and says so, the rule this change already sets for a
  next step, until the person saves or discards.
- The planted-fault runs for every other behaviour, and the CI runs listed above.
