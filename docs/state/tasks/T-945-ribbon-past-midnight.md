# T-945: the When ribbon knows the room's bookings past midnight

- Status: in review.
- Impact: 3 (a clash after midnight that nobody is warned about is found on the night). Effort: one day.
- Dependencies: the When ribbon's own room and what the person saw (T-939, T-894) and clock-change days (T-946), which
  change the same file.
- Source: a finding of the December 2026 review of the planner, taken by goal 22.

## What has changed

- The ribbon dropped every booking that did not touch the bar's own day before anything was judged. An evening typed as
  7pm to 2am over another booking at 00:30 was taken without a word: for a provisional time no warning, for a confirmed
  one a question, then the Diary's refusal, told as "just confirmed by someone else", which was not true. A client's
  proposal over a confirmed booking went to the office with nothing said. It now judges a time by every booking of the
  room it has read, the next morning's and the evening before's too: the same warning, the same refusal, the same
  turnaround guideline as within a day, for staff and for a client.
- The strip runs on to 04:00, where the venue's day ends, when the bar passes midnight or a booking (or the set-up
  before it) begins between midnight and 04:00. The next day's midnight is labelled by its name, "Sun". On every other
  day the strip is what it was, to the pixel.
- Seen in a real browser (Chromium, at 1366 by 641) on a Saturday night with another booking at 00:30, before and after:
  the bar of 19:00 to 02:00 ran off the strip's edge with nothing said, and now stands whole on it, told that it lands
  under that booking. A confirmed bar pulled over midnight left an empty strip under its question, and now stands where
  it was let go. An ordinary Saturday's ribbon is the same picture, byte for byte, at rest and held. A phone shows no
  ribbon.
- A client's ribbon reads one more venue day through the same door (GET /events/:id/room-day), so a time that runs on
  past 04:00 is judged too; for a hire of several days, each of them. It still shows busy and held times only, never a
  name, and only on the strip.
- Should that further day not be read, the ribbon says from when the room's bookings are not known, with "Try again",
  and says it again in the question of any time that ends near those hours or in them.
- The booking named when a bar stops is the one it stopped at. It was always the day's first confirmed one.
- A whole day either side of the bar is always in what the office's ribbon has read: a booking in the last day or so of
  the week read around the event's date is read for over the wider range.
- While a move let go by the pointer asks its question, the bar stands where it was let go. It stood twice as far along,
  on every day, because its place and the offset of the pull were added; on a strip that may change its length at that
  moment the offset would also have been in the wrong scale.
- A neighbour whose set-up already runs into a confirmed bar is no wall to the bar's other edge. Pulling the start of
  such a bar threw the start onto its end.

## Decisions

- Judging and drawing are apart: a time is judged by all that was read, and drawn are only the bookings that stand on
  the strip. Turnaround is hatched only beside a booking that is drawn, so an ordinary morning after a party that ended
  at midnight looks as it did; a bar put in that gap is told of the guideline.
- The strip never runs past 04:00. A bar that ends later is cut there, as the Diary's day view cuts it, and judged whole.
  A booking that began the same evening and crosses midnight does not make the strip longer by itself.
- The strip keeps its length while the bar or a marker is in the hand or the bar is settling, whatever a read brings.
- The ribbon's day stays the day the bar starts on: the date above the strip, and what a typed time means.
- No API change. The office's calendar read already held the next morning.

## Open

- For the founder to judge from the frames: whether the strip should run on to 04:00 on such nights (built), or stay at
  midnight and only say the warning; and whether a booking in the small hours alone should make it run on (built).
- On such a night an hour is a seventh narrower, so more of a neighbour's name is cut. While the bar itself passes
  midnight it covers the next day's name, and its own hours are what say it.
- Not changed: at the edge of the wider range, 90 days from the event's date, a booking just outside it is not known.
- Not changed: a bar pulled back over midnight goes off the strip's left edge until the Diary has answered; it is judged
  and told of what it meets. The questions and sentences name hours, not the day.
- The Diary's own day view judges a block pulled past midnight by the day on screen only. Read in its code, not changed
  here.
