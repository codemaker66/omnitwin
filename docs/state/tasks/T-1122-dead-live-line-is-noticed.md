# T-1122: a live line that has died is noticed within a minute

- Status: Done, in #855. Live since 28 December 2026, 16:40 UTC.
- Impact: 4. Effort: medium. Dependencies: none. No migration, no setting and no new route.
- Source: the reading of the whole code from 24 to 26 December 2026. Seen happen in a real browser before it was mended.

## What was wrong

No browser says in time that a line has died: when a router goes quiet without closing anything, the socket goes on reading as open. The
event-day board then said "Live" over an old day. In the trial a colleague made an urgent request; for the next 130 seconds, and for 40 more after
the router was back, the board said "Live" and "Nobody is waiting." The request never showed.

## What changes

- The page asks the server every 15 seconds, as before, and now watches whether anything comes back. A line that was asked and has brought nothing for 45
  seconds is let go there and then, and everything follows as for any other drop. The rule stands in one place and is used by the three parts of
  the web app that open a line: the requests, the Diary and the event-day board, and a layout that several people edit.
- Silence alone lets no line go. A browser runs a hidden tab's timers once a minute, and some lines are quiet by nature, so only a line that has not
  answered a question counts as dead. A dead line goes within a minute in a tab that is shown, within two in a hidden one, and about half a
  minute after a device wakes.
- The board's day and its requests come over two lines, and the board looked only at the day's. It now says "Live" only while both are up and,
  after the requests' was down, once their list has been read again.
- "Nobody is waiting." becomes "Nobody is left waiting on the list read at 17:16." once that line has been down for a minute, and at once where the day was read
  more than two minutes before.
- A line that works carries no more than before: 28 messages, 4 requests and 4 sockets in 68 seconds with two pages open, before and after.

## Left as it is, and known

- "Offline since" is when the page noticed, up to a minute after the line died.
- While the line is down the board does not ask by itself. "Refresh" does.
- When a device wakes from sleep on a line that has died, the board can say "Live" for up to half a minute more.

## Checks

- 21 new cases in six files. In each file some are red without the mend; the others say what must stay as it is. A hidden tab is run for 30 minutes with
  its timers late, healthy and then dead, for all three users of the rule.
- In a real browser on a phone's and a computer's width, through a relay that stops passing anything and closes nothing: "reconnecting…" by the
  65th second, the band by the 130th, "Live" with the urgent request first within 40 seconds of the router's return.
- In a real Chrome with six tabs for twelve minutes, by the second reader: hidden and healthy for nearly nine of them, no line was made anew. When every router
  died, the board that was shown stopped saying "Live" after 45 seconds, and the hidden ones let go after about 115. When the routers came back it was "Live" after 18
  and 33 seconds.
- Two readers before it went live: one who sent the first form back over the hidden tab and read this one, and the release lead.
- Types, lint and every other test: `scripts/check.sh` on a hosted machine, joined with other small mends, and the pull request's own run.
- Not tried: a real phone or tablet that sleeps, Safari, Firefox, and the live site.
