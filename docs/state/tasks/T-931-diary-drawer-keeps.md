# T-931: the Diary's booking drawer keeps what was typed

- Status: in review. Draft pull request; hosted CI is its test runner for typecheck, lint and the full suites.
- Impact: 2. Effort: two to three days. Dependencies: none.
- Source: a reading of the Diary's drawer, board and booking routes against the code on the default branch, plus two
  items read afterwards (the board's hold of a venue's reads when the server refuses them, and the Day view's drag
  across midnight).

## What has changed

Each item below is one commit holding its test and its fix.

- A next step in the booking drawer (Confirm, Extend, the step to provisional, every ending) waits while the form holds
  changes nobody saved. Nothing is sent; the drawer names the changed fields and asks for Save or Discard first. The
  line goes as soon as the form changes. `BookingDrawer.tsx`, `lib/drawer-form.ts`, `board-copy.ts`.
- The drawer's form is held from the press of Save, a new booking, a hold from an enquiry or any step until the answer.
  A failure gives the form back as it was sent, and focus goes back where it was unless the person has moved it.
  `BookingDrawer.tsx`.
- A viewing asked for again for the same enquiry, room and start is answered as booked only when it is the same
  viewing (end, host, title and note). Anything else is refused with 409 `VIEWING_EXISTS` and the viewing as it stands;
  nothing changes. The drawer names the viewing that stands and stays open. `routes/bookings.ts` (viewing handler
  only), `api/diary.ts`, `BookingDrawer.tsx`, `board-copy.ts`.
- A save that lands closes only the drawer that sent it, not a drawer opened since. `DiaryBoardPage.tsx`.
- The drawer and the changeover sheet close when the account's venue changes. `DiaryBoardPage.tsx`.
- A hold reminder goes only to someone who still owns the hold when it is sent: each owner is read again just before
  their reminder, by the rule that admitted them. `services/hold-reminders.ts`.
- A read of the venue's diary refused with 401 or 403 (the range on screen, or one read ahead) drops everything read
  for the venue: the board, the ranges kept for a quick return and the rooms. The drawer and changeover sheet close and
  the board says why. A read that fails on its way still keeps the board. `hooks/useCalendar.ts`,
  `DiaryBoardPage.tsx`, `board-copy.ts`.
- The Day view counts the next and previous days' confirmed bookings, already read ahead, while a booking is dragged:
  an evening moved to 19:00 to 02:00 now meets a confirmed booking at 00:30 the next morning in the same room, on the
  night the clocks go back as on any other. `DiaryBoardPage.tsx`, `hooks/useCalendar.ts`.

Already repaired before this task, so unchanged here: the drawer's two-notes corners (a note typed while another
version arrives), repaired by #631.

## Checked

- Each behaviour's test was run on the unfixed code first and failed; the drawer, board page, viewing and calendar-hook
  files then passed with their fixes, as listed in the pull request's table.
- The viewing and reminder cases run on real PostgreSQL.
- Not run on this machine and left to the pull request's CI: the web and api typechecks, eslint on the changed files,
  the full suites, and the planted-fault runs (the pull request lists which).

## Open

- The planted-fault runs for every behaviour.
- The passing run of the reminder case on PostgreSQL after its fix, if CI's PostgreSQL job does not include it.
