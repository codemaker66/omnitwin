# T-688 · Colour cues on the hallkeepers’ Day Board

- This part of [T-688](../tasks.md) is in progress. Impact 4, effort 2, depends on T-651.
- Requested 17 December 2026 for staff who read the timetable on a screen throughout their shift.

## 17 December 2026

The office and wall displays use the same booking times, room observations
and request ownership. A change of instruction gives the booking two soft
pulses. A steady edge, an icon and words identify the cue afterwards.
The live dot and the request ring keep their existing rhythm. The board
stops motion on stale data and honours reduced motion.

Green marks organisers and setup, amber marks guests, deeper orange marks
doors and the last part of a booking, oxblood marks live, and sage marks
clear-down. Blue picks out the next scheduled activity from ten minutes
before its start. The desk names the activity. The wall omits its free
text. Finishing reminders are at fifteen and five minutes. Clear-down
gets another cue with five minutes left. Red marks risk or an urgent
request. Copper marks an ordinary request or a change to read.

The office also sees purple for suppliers due within fifteen minutes or
late by the door list’s rule, and a warning for a turn-round with nobody
on setup in the published rota. Neither read is made on the wall. The
clock alone never proves that a person arrived or that a booking overran.
Paper omits the additional live instructions.

Local checks passed for the page, room rows and stylesheet, 174 tests
in total. They cover a change of lead booking at doors, a late supplier
across clear-down, overlapping requests, printing, the wall’s wording,
and stopping on disconnect. The browser cases check the coloured edges
on the wall and with reduced motion. The live check
remains pending.

## 21 December 2026

The release review of 17 December asked for one more push. What changed:

- An edge pulses only for an instruction that was not standing when the
  board last looked. Before, it pulsed again whenever a stronger one went:
  a request taken, a supplier marked in. It does not pulse for the first
  read of the suppliers or the rota, or for a booking that has just
  appeared.
- A frozen board keeps its edges and words. Before, it dropped them.
  What changed meanwhile pulses once when the board is live again.
- The setup-rota line and the day's sentence now follow one rule for when
  nobody is on setup, and a late supplier is said of a provisional booking
  in both places.
- Under a request or a risk, the line keeps its own colour and icon.
- The edge is drawn at full strength at rest. At the earlier 65 per cent
  most colours stood at 2.1 to 2.8:1 against the sheet, under the 3:1 the
  design document promises. The two new colours are in that document and in
  the contrast test.
- Heather was suggested for suppliers and is not used: since 4 October 2026
  it marks where something came from, never how it stands.

The browser cases now read the instruction lines on the office board, the
wall and a 1280 by 720 wall, and cross 13:05 on a running clock with and
without reduced motion.

To do later: say a new instruction to screen readers (WCAG 4.1.3).

## 22 December 2026

The edges and pulses are carried into the board that puts the sentence first
([T-753](T-753-day-board-sentence-first.md)). There, a request takes no edge,
because the cards draw no request: the next action and the panel of unclaimed
requests say it.
