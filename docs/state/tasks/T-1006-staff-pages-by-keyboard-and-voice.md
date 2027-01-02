# T-1006: the staff pages by keyboard, by voice and by screen reader

Somebody who works without a mouse could not do on the staff pages what everybody else could. Said to a voice program, "click Find" or
"click 24 In use" found nothing, because the button was called something else than the words on it. With the Tab key, the control in use
could stop under the page's header. On a low window "Open Diary" on the Diary's welcome stood below the edge.

## What changes

- **Controls are called what they show.** The header's Find and account buttons, the stage buttons, every row of Enquiries, Pipeline,
  Clients and Reviews, the Diary's bookings, days and slips, the Rota's day tabs and the stock list: each is named by the words on it,
  in their order, and then by what a screen reader should also hear, such as the whole date. What the row draws for the eye alone (a
  short date tile, initials, a message cut short) is left out of the name.
- **The header no longer covers the control in use.** The page keeps the header's own height free at its top, also when the header
  wraps on a phone.
- **"Open Diary" stays in the window.** The welcome's words scroll and the button stays below them.
- **A date or a time field shows its ring** for as long as the keyboard is in it, as a text field does.
- **Every staff page has one first heading.** Where a page draws none, a screen reader hears the page's name. The setup sheet's progress
  is said as a count, the squares of the Diary's week are named groups, and the screen after a fault has a main part.
- **The rooms on the front page scroll with the arrow keys.** The wedding prices there already stand beside their names.

Nothing else looks different: no text, size or colour of a page is changed.

## Left for later

- On the event-day page "Log issue" comes after about 45 task buttons, and its timeline does not yet scroll with the arrow keys.
- In the office's look at a proposal the keyboard does not start at the preview.

## Checks

- `src/test/control-names.ts` reads a page as a voice program does and lists every control whose name does not hold the words that it
  shows. The header, the desks, the stock, the Rota, the prices and the Diary's three views are held to it.
- `DashboardLayout.keep-clear`, `DashboardLayout.page-heading`, `welcome-panel-window` and `global-css-date-field-focus` hold the
  header, the first heading, the welcome's button and the ring.
