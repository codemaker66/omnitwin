# T-NNN: every hour on the staff's pages is by their venue's own clock

- Status: In progress.
- Impact: 3. Effort: small. Dependencies: none. No migration and no setting.
- Source: six findings of the reviews of November and December 2026.

## What changes

A venue has a time zone on its record. Many pages of its staff read London's clock all the same, or the clock of the device in somebody's hand, and wrote
bookings down by it. For a venue in Glasgow both are right nearly always. For one in New York a dinner typed for 18:00 was stored for 13:00 there, a free room was
quoted on the wrong day late in the evening, and an urgent email rang in the middle of its night.

The sign-in now says which clock the venue keeps (`GET /auth/me`, `venueTimeZone`), before a page of its staff is drawn. `packages/web/src/lib/venue-zone.ts` holds
it, and every page that names no clock reads by that one: the Diary, Find, the enquiries and a reply to one, a deal's and a follow-up's due day, the conversations,
the day board, the operations review of a layout. On the server the quiet hours of an escalation, "today" in the lists of clients and deals, the hours a prepared
move names and the day an enquiry came in go by it too.

Whoever is not staff of a venue (a client, a visitor, the platform's own people) reads by the clock they read by before. The client's proposal page keeps
London's by name: it does not learn its venue's zone yet, and reads by it only which day today is and on which day and at what hour something was signed.

A due day is noon on the venue's clock. For Glasgow in summer that is 11:00 in the record where it was 12:00: the same day, as the server itself writes it.

## When it goes wrong

- The venue's clock cannot be read: the sign-in's question fails and the page offers to try again, as when the person cannot be read. It never falls back to London
  for a venue that is somewhere else, because hours written down by the wrong clock would stay.
- A zone that no clock can be read by, on the server or in this browser, is London's, as it was.
- A page from before beside this server, and this page beside an older server: London, as before.

## Left as it is, and known

- The planner's own strip and its saved line keep the zone they are given, or London.
- The hall's sun and light are the Trades Hall's, and keep its clock by name.
- Bookings written down by a wrong clock before this stay as they were written. No venue outside the United Kingdom has any.

## Checks

- On PostgreSQL, a venue in New York beside one in Glasgow: the sign-in, the quiet hours, "today", a prepared move, and a clock that cannot be read.
- In the web app, venues in New York, Chicago and Auckland: a booking typed and read back, a search for a free day, a reply's day, a due day, a review's hours.

## Going back

A plain revert. Nothing is stored in another way.
