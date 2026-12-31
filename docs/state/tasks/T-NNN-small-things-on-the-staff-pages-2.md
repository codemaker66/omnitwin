# T-NNN: small things on the staff's pages, the second batch

- Status: In progress.
- Impact: 2. Effort: small. Dependencies: none. No migration and no setting.
- Source: six findings of the reviews of November and December 2026.

## What changes

1. **A summary that was asked for stays.** On an enquiry, "Draft with AI" let go of its summary, and of one that was still being made, when its section was closed. It
   is there now when the section is opened again, for as long as that enquiry is open. Another enquiry never shows it. Where the enquiry has gone on since (its stage,
   its date, its guests), a line under the summary says so.
2. **A board that is refused says so.** The event-day board of another venue read "could not be loaded", with a Retry that could only be refused again. It says now that
   the board is another venue's and that an account works at one, and offers the person's own Day Board. An address with no event behind it, or one that was cut short,
   says that. Whoever has no invitation yet is sent to their own venue admin. Anything else reads as before.
3. **The Diary's guide keeps its button in view.** On a short window or a phone "Open Diary" lay below the edge of the panel. The words scroll now, by the keyboard too,
   and the button stands under them.
4. **The keyboard's place is never under the header.** Going back up a staff page with Shift+Tab, a button could take the keyboard while the header that stays at the top
   lay over it. The staff pages keep it clear (WCAG 2.4.11): "Log a call" and the reply letter, which keep a distance of their own, keep the header's now where they go
   with the page. Of a date, a time and a longer text the browser brings into view only the part that takes the keys, by no distance: the workspace brings those into
   view itself once Tab has come to them. The Diary's timetables scroll inside boxes of their own; there the page keeps the distance and the boxes do not. In the week's overview the arrow
   keys bring each booking into a low box too, from its first line when it is taller than what the box shows. The day and the timeline were not looked at in a low box.
5. **The Enquiries desk counts its stages in one question.** It asked the API six for the line of six numbers. `GET /enquiries/counts` answers them in two statements, by
   the same rule of who may read what as the list, with the new enquiry left untouched longest.
6. **The package's `start` is the image's own command.** Without the condition that the image gives, the built API found the packages' sources and stopped.

## When it goes wrong

- This page beside an API from before: the counts are read from the lists as they were, on a 400 or a 404. When the API cannot answer at all they are not asked for six
  times over: the desk says that they could not be read, as before.
- An older page beside this API asks the lists, which answer as they did.

## Checks

- On PostgreSQL: the counts beside the list's own totals, for a venue's staff and for a client, and the number of statements.
- Without a database: the counts' scope for seven kinds of reader is the list's, word for word; nobody who is not signed in gets them.
- In a browser: a walk back up by Shift+Tab, looking at each stop for what lies on it, on the Diary at 1366 x 641 and 390 x 844 and on the Enquiries desk with a call open
  at 390 x 844; the arrow keys down and up one day of the week's overview at 781 x 366, a laptop with the page at 175 % of its size; and the guide's button at both sizes.
  No other page was walked.
- In the web app: the summary closed and opened, also while it is made; the refused, the missing and the failed board; the older API.

## Going back

A plain revert. Nothing is stored in another way.
