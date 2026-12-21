# T-931: the Diary's booking drawer keeps what was typed

- Status: in review. Draft pull request; hosted CI is its test runner for typecheck, lint, the full suites and every
  case added since 20 December.
- Impact: 2. Effort: two to three days. Dependencies: none.
- Source: a reading of the Diary's drawer, board and booking routes against the code on the default branch, two items
  read afterwards (the board's hold of a venue's reads when the server refuses them, and the Day view's drag across
  midnight), and an independent review of the branch on 21 December.

## What has changed

Each item below is one commit holding its test and its fix.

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
  refusing the diary), the drawer and the changeover sheet close, a move's notice and its Undo go with the board's Undo
  history, a drag or a move waiting to be confirmed is cancelled, an enquiry waiting to open a drawer is dropped, and a
  drawer's save or refusal, or a move, landing afterwards is not applied. `DiaryBoardPage.tsx`.
- A hold reminder goes only about a hold still live with the decision date the pass read, and only to someone who
  still owns it: both are read again just before each reminder, and again before each retry after a mail provider
  failure it may recover from. `services/hold-reminders.ts`, `services/email.ts` (an optional check before a retry).
- A read of the venue's diary refused with 401 or 403 (the range on screen, or one read ahead, also one landing just
  after the refusal) drops everything read for the venue: the board, the ranges kept for a quick return and the rooms.
  The board says why. A read that fails on its way still keeps the board. `hooks/useCalendar.ts`,
  `DiaryBoardPage.tsx`, `board-copy.ts`.
- The Day view counts the next and previous days' confirmed bookings, already read ahead, while a booking is dragged:
  an evening moved to 19:00 to 02:00 now meets a confirmed booking at 00:30 the next morning in the same room, on the
  night the clocks go back as on any other. The day shown decides for every booking it holds, drawn or not.
  `DiaryBoardPage.tsx`, `hooks/useCalendar.ts`.

Already repaired before this task, so unchanged here: the drawer's two-notes corners (a note typed while another
version arrives), repaired by #631.

## Checked

What ran on this machine, each run logged:

- Failing first, on the unfixed code, with real assertion failures: the drawer's step-waits, form-held and viewing
  cases (16 of 17 failed; the one that passed guards the fix); the board page's own-drawer and venue cases (4 of 5
  failed; the one that passed guards the fix); the viewing case on PostgreSQL; the reminder owner-removed case on
  PostgreSQL; the board page's refused-read and past-midnight cases (4 of 4 failed).
- Passing after their fixes, on the default branch of 19 December: the whole drawer file, the whole board page file
  and the viewing cases on PostgreSQL.
- On 21 December, at this change's final code: the whole drawer file passed (110 of 110) and the whole board page
  file passed (116 of 116). The drawer's new cases for a save with a question open and for emptied fields, run on the
  drawer and form as they were before those fixes: 8 of 9 failed with assertion failures, the one passing being the
  guard "still closes with the save when no next step is being asked".

Not run on this machine, left to the pull request's CI:

- The calendar hook's file, failing first and passing.
- Every api case added or changed on 20 and 21 December, failing first and passing: the reminder cases on PostgreSQL,
  the host id case, the mailer's retry check.
- Failing first for the board page's cases added on 21 December (the let-go cases, the linked enquiry after a venue
  change, the day shown when cancelled bookings are hidden).
- The web and api typechecks, eslint on the changed files, the full suites and every planted fault.

## Open

- Switching the drawer to another booking, a new booking or a changeover while it holds unsaved changes, or while its
  save is on its way, still replaces it. Recommended: the switch waits and says so, as a next step does, until the
  person saves or discards; a founder's decision on that behaviour is needed before it is built.
- The planted-fault runs for every behaviour, and the CI runs listed above.
