# T-946: the When ribbon is as long as the day really is when the clocks change

- Status: in review.
- Impact: 2 (two days a year: in October the end of an evening booking was out of sight and out of reach, and in March
  the strip showed an hour that does not exist). Effort: half a day.
- Dependencies: none.
- Source: a finding of the December 2026 review of the planner, taken by goal 22.

## What has changed

- The strip was always 24 hours wide. On the last Sunday of October, which has 25 hours, everything after the change was
  drawn an hour too far right: a booking of 19:00 to midnight ran off the edge with the handle that moves its end. On the
  last Sunday of March, which has 23, it was drawn an hour short: a booking that ends at midnight seemed to end at 23:00
  with an empty hour after it that does not exist.
- The strip is now as long as its day. One scale, the strip's width over the day's real hours, serves the hour labels,
  the line at now, the other bookings, their turnaround, the bar, its markers and the place it would land, and it serves
  the sums of a drag of the bar, of either end and of a marker.
- The hour labels are every third hour of the clock the ribbon is given (the venue's on the client's ribbon, London's on
  the staff ribbon; see Decisions): 00:00, 03:00 and so on to 21:00, on every day of the year. They were every third tick by count, which read 00:00, 02:00, 05:00 in October and 00:00, 04:00, 07:00 in March.
  On those two days the gap that holds the change is four hours wide, or two.
- An ordinary day is as it was, to the pixel.

## Decisions

- The day's length is never the computer's. On the client's ribbon it is the venue's, from the venue's own time zone
  as the client's schedule gives it. On the staff ribbon it is London's: that ribbon is given the London zone
  (`VENUE_TIME_ZONE` in `WhenRibbon.tsx`), and its day is built by `boardRange` with no zone, which falls back to
  London (`buildRibbonDay` in `when-ribbon-model.ts`). London is the venue's own zone for the one venue there is today.
  T-978 gives the staff ribbon the venue's own time zone.
- The scale is worked out from the stretch of time the strip shows, so a strip that shows another stretch (T-945, nights
  that run past midnight) needs no other sum.
- As in the Diary, the two 01:30s of October are both written "01:30".

## Checked

- 36 cases on 25 October 2026, 31 October 2027 and 28 March 2027 (Glasgow), 1 November 2026 (New York) and two ordinary
  days: what is drawn, and what a pull of the bar, its start, its end or a marker, a nudge from the keys, a tap and a
  typed time work out; a bar stopped by another booking, the spring's landing and a "Leave it" on the long day; and a
  colleague's move from the ordinary Saturday to the long Sunday under a ribbon that stands. On the code before the
  change 31 fail; the 5 that pass are the ordinary days and the taps, which were right before.
- The ribbon's cases with the computer itself on New York's clock: all pass. 25 planted faults, all caught.
- In Chromium at 1366 by 641, before and after, on 25 October 2026, 28 March 2027 and an ordinary Saturday: a booking
  to midnight now ends at the strip's edge on all three (before, 31 px past it in October and 31 px short of it in
  March), a bar let go five real hours along is sent five real hours along (before, 14:15 to 19:15 for 14:00 to 19:00
  in October and 13:45 to 18:45 in March), and the ordinary day's ribbon is the same picture, byte for byte.

## Open

- Not changed: a time typed in October's repeated hour means the second one, and one typed in March's missing hour lands
  an hour later, as in the Diary's own drawer, so "1am to 2am" that day is refused as ending when it starts. A window
  typed from midnight to midnight on the 25-hour day is refused as longer than a day.
- Every third hour of the venue's clock suits a venue whose clocks change at 01:00, as Glasgow's do. Where they change
  at 03:00 or at midnight a label would be written twice or not at all on those days, each still at its true place. No
  such venue exists today.
- Worked out, not seen: on 28 March the first gap is two hours wide, so in a window between about 900 and 1,030 px wide
  "00:00" and "03:00" would touch on that one day.
- Bookings that run past midnight are T-945.
- Follow-up: T-978, the staff When ribbon shows the venue's own time zone. Until then the staff ribbon's day, labels and
  scale are London's, whatever the venue's zone.
