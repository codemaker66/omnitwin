# T-NNN: every hour on the staff's pages is by their venue's own clock

- Status: In progress.
- Impact: 3. Effort: small. Dependencies: none. No migration and no setting.
- Source: six findings of the reviews of November and December 2026.

## What changes

A venue has a time zone on its record. Many pages of its staff read London's clock all the same, or the clock of the device in somebody's hand, and wrote
bookings down by it. For a venue in Glasgow both are right nearly always. For one in New York a dinner typed for 18:00 was stored for 13:00 there, a free room was
quoted on the wrong day late in the evening, and an urgent email rang in the middle of its night.

The sign-in now says which clock the venue keeps (`GET /auth/me`, `venueTimeZone`), before a page of its staff is drawn. `packages/web/src/lib/venue-zone.ts` holds
it, and what asks for an hour without naming a clock reads by that one: the Diary, Find, the enquiries and a reply to one, a deal's and a follow-up's due day, the conversations,
the day board, the operations review of a layout. On the server the quiet hours of an escalation, "today" in the lists of clients and deals, the hours a prepared
move names and the day an enquiry came in go by it too.

Whoever is not staff of a venue (a client, a visitor, the platform's own people) reads by the clock they read by before. The client's proposal page keeps
London's by name: it does not learn its venue's zone yet, and reads by it only which day today is and on which day and at what hour something was signed.

A due day is noon on the venue's clock. For Glasgow in summer that is 11:00 in the record where it was 12:00: the same day, as the server itself writes it.

Because the clock is asked now, three things that passed before are said, at the Trades Hall too:

- A due day whose year has two figures (0026-10-09, which a date field takes for a date) is not saved: the deal and the follow-up ask for the year in full. It was
  kept as a day in the year 26.
- "Go to date" and Find read a year that begins with 0 as no date.
- The operations review refuses an hour that the clocks skip and a date that is not finished, each with its reason. It moved the first in silence and sent the second.

The end of a venue's quiet hours is looked for from now on. It was looked for from three hours before midnight in UTC, which is a day late for a venue half a
day ahead of London, and too early to find an afternoon's end for one far behind it.

## When it goes wrong

- The venue's clock cannot be read: the sign-in's question fails and the page offers to try again, as when the person cannot be read. It never falls back to London
  for a venue that is somewhere else, because hours written down by the wrong clock would stay.
- A zone that no clock can be read by, on the server or in this browser, is London's, as it was.
- A page from before beside this server, and this page beside an older server: London, as before.

## Left as it is, and known

- The planner's own strip and its saved line keep the zone they are given, or London.
- A few lines of the staff's pages show an hour by the device or by London, and write none down: when a layout was approved in the reviews, when a sheet was last read,
  when somebody joined the team, a stock line's last change.
- The hall's sun and light are the Trades Hall's, and keep its clock by name.
- Bookings written down by a wrong clock before this stay as they were written. No venue outside the United Kingdom has any.

## Checks

- On PostgreSQL, a venue in New York beside one in Glasgow: the sign-in, the quiet hours, "today", a prepared move, and a clock that cannot be read.
- In the web app, venues in New York, Chicago and Auckland: a booking typed and read back, a search for a free day, a reply's day, a due day, a review's hours. Quiet hours in Auckland, Sydney, Tokyo, Los Angeles and Honolulu; both passes of the hour that comes twice in Glasgow.

## Going back

A plain revert. Nothing is stored in another way.
