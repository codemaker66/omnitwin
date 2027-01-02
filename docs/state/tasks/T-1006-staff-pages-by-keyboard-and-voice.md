# T-1006: the staff pages by keyboard, by voice and by screen reader

Somebody who works without a mouse could not do on the staff pages what everybody else could. Said to a voice program, "click Find" or
"click 24 In use" found nothing, because the button was called something else than the words on it. A screen reader found pages without a
first heading, and groups without a name.

## What changes

- **Controls are called what they show.** The header's Find and account buttons, the stage buttons, every row of Enquiries, Pipeline,
  Clients and Reviews, the Diary's bookings, days and slips, the Rota's day tabs and the stock list: each is named by the words on it,
  in their order, and then by what a screen reader should also hear, such as the whole date. What the row draws for the eye alone (a
  short date tile, initials, a message cut short) is left out of the name. Short buttons beside an item begin with their own words
  too: "Take off", "Move up", "Use that", "Review request", "Open it again".
- **Every staff page has one first heading.** Where a page draws none, a screen reader hears the page's name. The setup sheet's progress
  is said as a count, the squares of the Diary's week are named groups, and the screen after a fault has a main part.
- **The rooms on the front page scroll with the arrow keys.** The wedding prices there already stand beside their names.

Nothing else looks different: no text, size or colour of a page is changed.

The header that covered the control in use, "Open Diary" below the edge of a low window, and the event-day page's long way to "Log issue"
each have a change of their own.

## Left for later

- In the office's look at a proposal the keyboard does not start at the preview.
- The rows of Proposals, the Day Board's events, the Rota's shifts, a client's history and Find's results already say every word they
  show and can be picked by their title, but say the words in another order than they stand in.

## Checks

- `src/test/control-names.ts` reads a page as a voice program does and lists every control whose name does not hold the words that it
  shows. The header, the desks, the stock, the Rota, the prices and the Diary's three views are held to it.
- `DashboardLayout.page-heading` holds the first heading.
