# T-946: the When ribbon is as long as the day really is when the clocks change

- Status: in review.
- Impact: 2 (two days a year: in October the end of an evening booking was out of sight and out of reach, and in March
  the strip showed an hour that does not exist). Effort: half a day.
- Dependencies: the When ribbon's own room and what the person saw (T-939, T-894), which changes the same file.
- Source: a finding of the December 2026 review of the planner, taken by goal 22.

## What has changed

- The strip was always 24 hours wide. On the last Sunday of October, which has 25 hours, everything after the change was
  drawn an hour too far right: a booking of 19:00 to midnight ran off the edge with the handle that moves its end. On the
  last Sunday of March, which has 23, it was drawn an hour short: a booking that ends at midnight seemed to end at 23:00
  with an empty hour after it that does not exist.
- The strip is now as long as its day. One scale, the strip's width over the day's real hours, serves the hour labels,
  the line at now, the other bookings, their turnaround, the bar, its markers and the place it would land, and it serves
  the sums of a drag of the bar, of either end and of a marker.
- The hour labels are every third hour of the venue's own clock: 00:00, 03:00 and so on to 21:00, on every day of the
  year. They were every third tick by count, which read 00:00, 02:00, 05:00 in October and 00:00, 04:00, 07:00 in March.
  On those two days the gap that holds the change is four hours wide, or two.
- An ordinary day is as it was, to the pixel.
- Seen in a real browser (Chromium, at 1366 by 641) on 25 October 2026, 28 March 2027 and an ordinary Saturday, before
  and after: a booking to midnight ends at the strip's edge on all three, a bar let go five hours along is sent five real
  hours along, and the ordinary day's ribbon is the same picture, byte for byte.

## Decisions

- The day's length is the venue's, from its own time zone, never the computer's.
- The scale is worked out from the stretch of time the strip shows, so a strip that shows another stretch (T-945, nights
  that run past midnight) needs no other sum.
- As in the Diary, the two 01:30s of October are both written "01:30".

## Open

- Not changed: a time typed in October's repeated hour means the second one, and one typed in March's missing hour lands
  an hour later, as in the Diary's own drawer, so "1am to 2am" that day is refused as ending when it starts. A window
  typed from midnight to midnight on the 25-hour day is refused as longer than a day.
- On these two days no case holds the bar against another booking, pulls its start, or changes the day under a ribbon
  that stands. One scale serves all three today. T-945, where the strip can run past its day, is the place for them.
- Seen here in the browser and not changed, as it has another cause and happens on every day: when a move let go by the
  pointer asks first, the bar stands twice as far along as it was pulled until the question is answered. What is asked
  and sent is right.
- Bookings that run past midnight are T-945.
