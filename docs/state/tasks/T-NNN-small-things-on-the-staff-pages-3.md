# T-NNN: small things on the staff's pages, the third batch

- Status: In progress.
- Impact: 2. Effort: small. Dependencies: none. No migration and no setting.
- Source: findings of the reviews of November and December 2026.

## What changes

1. **The wall display is drawn once.** The Day Board on the wall says that it is the whole screen only once it is there. The staff pages' frame then put it into another
   place of the tree, so the board was thrown away and everything it had read was read again. It keeps its place now with the header and without it.
2. **Two pages of Venviewer's own open for whom the menu names them.** "Capture intake" and the register of scans stand in the menu of every Venviewer administrator, and
   refused those who were not an administrator of a venue too. The API asks for the first alone, and so do the pages now.
3. **The scan desk keeps what it read.** "Re-read ledgers" emptied the page until the answer came, and a failure left nothing. The last reading stays, with the time it was
   read and what became of the press. Where the inspection chose no file, the page says that nothing was staged and not that a stage was verified.
4. **The event-day board by keyboard and by ear.** The form for an issue stood behind three buttons for each task of the day: the first stop of Tab leads to it now. The
   timeline of phases, which goes off to the side on a phone, takes the focus, so the arrow keys bring the last phase into view, and its snapping no longer pulls them back. A task's and an issue's buttons
   are a group with its name; the same is mended where a plain block had a name that no screen reader speaks (the plan's view on the setup sheet, the week's likely events in the rota,
   the registry's numbers, a strategy's spacing, a square of the Diary's week). A phase in that week says its room and day. The bar that only draws the progress is not read out:
   the numbers stand beside it.
5. **Inventory on a phone.** How many filters are set is heard although it is not drawn there, and a button no longer changes by a filter under the pointer but by a colour of the house.
6. **The house's own colours** on the AI summary of an enquiry and on the page that says that the 3D rooms are not ready; the second opens the tour in the same tab, and no longer shows the arrow that says otherwise.
7. **A date typed, then a time.** A box for a date took a year of six figures, so the browser waited for two more and wrote the time into the year: 20 June 2026, 18:30 became the
   year 202618. 25 boxes said no latest day; each has one now, in a year of four figures, and `date-boxes.test.ts` keeps it so.
8. **Out with what does nothing:** a switch for traces that are never recorded, and a rule of style nobody uses. The API no longer builds and
   hashes a made-up replay file each time it starts: only tests read it. A comment on `/tour` said that its address stays; it does not.

## When it goes wrong

- The scan desk: a reading that fails leaves the last one, says that it could not be read again and since when what stands there is known.
- The way to the issue form does nothing but move the focus: nothing is written and nothing is sent.

## Checks

- In the web app: the wall's page is mounted once and reads once; both pages for a Venviewer administrator who has no venue, and refused to a venue's own; the scan desk read again, failed
  and empty; the board's way to the report, its timeline and its names; the Diary's week without a name on a plain block.
- `e2e/event-day-offline.spec.ts`: on a phone the arrow keys bring the last phase of the day into view. `e2e/diary-timetable.spec.ts`: a date and a time typed straight after one another.
- Looked at in a browser at 390 and 1440 px: the way to the report and the timeline by the keyboard alone; the contrast of the summary and of the page for the 3D rooms.

## Going back

A plain revert. Nothing is stored in another way.
