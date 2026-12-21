# T-953: the When ribbon's bar stands where it was pulled while its question stands

- Status: in review.
- Impact: 2 (every move by hand that asks first: a confirmed booking moved by staff, and every time a client
  proposes. The question named the right hours and nothing wrong was sent, but the bar stood under other hours).
  Effort: half a day.
- Dependencies: none.
- Source: seen in the browser on every day while the When ribbon's clock-change days were checked (T-946).

## What has changed

- The bar is drawn at the hours it shows (its left edge) plus an offset that the hand, and then the spring, gives it
  from there. When a bar let go by the pointer asked first, the question showed the asked hours, so the left edge
  moved to them, and the offset that had carried the bar there stayed. Until the question was answered the bar stood
  twice as far along as it was pulled: at 1366 by 641, pulled 94 px from 408 px, it stood at 597 px, under hours
  three hours later than the ones asked about.
- The offset now goes in the same render that shows the asked hours, so the bar stands once as far along as it was
  pulled, and no frame is painted with the one and not the other. "Move it" leaves it there. "Leave it", Escape and
  a typed time that cannot be read take it home from where it stands, in one movement. A bar that bounced off
  another booking stands against that booking while it asks. A client's proposal is drawn the same way.
- A bar let go no longer jumps back to where it began before the spring carries it on: the spring now starts from
  where the hand let go. This was so on every drop, whether it asked or not, and had the same cause: the offset the
  hand gave was never told to the spring.
- A time typed while a dropped bar is still settling sets that drop aside: the typed question stands, with the bar
  at its hours. A colleague's move of the booking while a question stands closes it and puts the bar at the
  booking's new hours at once, as before.
- Times put in from the keys, typed, or put back by Undo were never carried by an offset; they are drawn at their
  hours at once, as before.
- A bar taken again by the hand while it settles, or while it goes home after "Leave it", is taken where it stands.
  Before, the press set the drop aside: the bar went back to where the booking was and trailed the hand by as far,
  and a provisional booking was then sent to its first hours plus the small adjustment, not where the person aimed.
  On the first head of this change, whose spring starts from the hand, that was a jump: pulled 83 px, let go and
  pressed again two frames later, the bar went back 83 px at the press. On master the bar had already gone back at
  the release.
  - By its middle, it keeps the offset it stands at, and the pull is measured from there: it follows the hand with no
    jump, and lands, or asks, where it is let go the second time.
  - By an end, which moves the bar's edges and not its offset: settling onto a drop, it is taken at the hours it was
    landing on (a few pixels from where it stood) and the end is pulled from there, so the move and the new length
    go, or are asked about, together, and "Leave it" takes it home in one movement; going home, it is home at once.
  - A press that goes no further than a tap, or that the browser takes away, leaves it to land where it was going:
    on its drop, or home.
  - While it settles onto a drop (under a second), the bar's keys wait, as they do while a question stands: before,
    an arrow there held an hour from where the booking had been, drawn over the landing.
  - A press while its question stands takes nothing, as before; a colleague's change landing while the bar is taken
    again ends the pull, and the bar stands at the booking's new hours.

## Decisions

- The offset is one number, drawn by one function and held by the spring, so what is drawn and where the spring
  starts cannot part.
- It changes only in the render that changes the hours shown (a layout effect on the question and on the hours a
  move puts the booking at), never in the handler that asks.
- The hand takes the bar where it is drawn. Its middle keeps the offset; an end, whose pull changes the bar's edges,
  takes the landing's hours instead, and what it sends is judged against the booking's own hours, so that a tap on
  an end still lands the move.

## Checked

- 20 cases run the spring frame by frame and look at every place the bar is painted at: after a drag that asks, the
  bar's left edge plus its offset is where the asked hours stand, and it got there from the hand without a jump; the
  same after "Leave it", Escape, "Move it", a bounce off another booking, with less motion asked for, for a client,
  for a pulled end and a pulled marker, a window made narrower, a time typed over the question, a colleague's move,
  and the same pull twice. On the code before the change 15 fail; the 5 that pass are those that were right before
  (an end or a marker pulled, a colleague's move).
- 12 cases of the bar taken again: by its middle (a provisional booking, a confirmed one, a tap, a press the browser
  takes away), by an end (a provisional booking, a confirmed one with "Leave it", a tap, and as it goes home), while
  its question stands, a key pressed while it settles, a colleague's change landing during the second pull, and a tap
  and a pull as it goes home after "Leave it". Every place the bar is painted at is looked at, and what is sent. On
  the head first reviewed, 10 fail; the 2 that pass are a press while the question stands and an end taken as the bar
  goes home, which were right and are kept.
- 22 planted faults, each a changed decision in the ribbon, all caught: 14 from before, and 8 for the bar taken again
  (its offset zeroed at a press of its middle, the pull measured from the press, a tap sent home, an end taken at the
  booking's hours, the drop judged against the landing, an end's "Leave it" not carried home, the keys holding an hour
  while it settles, and a press the browser takes away sent home).
- In Chromium at 1366 by 641, before and after, the bar measured in every painted frame from the moment it is let
  go until it is at rest. Pulled 94 px from 408 px, it now stands at 503 px while the question stands, where the
  asked hours are (before, 597). "Leave it" takes it home in steps of under 8 px a frame (before, a 95 px jump came
  first), and "Move it" leaves it where it stands. Pushed past the breakfast, it stands against it at 314 px (before,
  220, over the breakfast). The same pull twice stands at the same place, and a client's proposal, less motion and a
  window made narrower with the question open all stand at the asked hours.
- In the same browser, the bar pulled two hours and 3.5 px, let go, pressed again where it was drawn while it still
  settled, and pulled half an hour on, measured in every painted frame. Now it stands at 473.8 px both before the press
  and two frames after it, follows the hand, and comes to rest at 486.9 px, where 15:30 stands, in steps of at most
  2.6 px; a provisional booking is sent at 15:30 – 19:30, and a confirmed one asks about 15:30 – 19:30 and sends that
  on "Move it". On the head first reviewed, the press threw the bar back 65.4 px in one frame, and 13:30 – 17:30 was
  sent or asked about. Before that head, the bar had already gone back at the release; the second press threw it back
  another 11.3 px, and 13:30 – 17:30 was sent too.

## Open

- Worked out, not measured: taken again in the middle of a bounce, while it gives into the other booking, the bar
  steps back at the first move by the difference between where it stood and the rubber's give for the same push (a
  few pixels), since the wall is felt again from where it stands.
- The phase markers are not held while the bar settles; only the bar's own keys wait. That is older than this change
  and was not tried here.
- Nights that run past midnight are T-945, which builds on this.
