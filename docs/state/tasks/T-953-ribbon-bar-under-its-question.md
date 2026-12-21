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
- The hand takes the bar where it is drawn when it takes it again while it settles onto a drop or goes home after "Leave
  it", and when it takes it while an hour is held from the keys. Before, a press then set that movement or hold aside:
  the bar went back to the booking's own hours and trailed the hand by as far, and a provisional booking was then sent
  to its own hours plus the second pull, not where the person aimed. On the first head of this change, whose spring
  starts from the hand, a press as the bar settled was a jump of the whole pull: pulled 83 px, let go and pressed again
  two frames later, it went back 83 px at the press. On master the bar had already gone back at the release, and a
  press while an hour was held from the keys went back by that hour.
  - By its middle, it keeps the offset it is drawn at from the booking's hours, an hour held from the keys included,
    and the pull is measured from there: it follows the hand with no jump, and lands, or asks, where it is let go.
  - By an end, which moves the bar's edges and not its offset: settling onto a drop, it is taken at the hours it was
    landing on (within a few pixels of where it was drawn after an ordinary drop; in a bounce off another booking,
    within that booking's give), and while an hour is held from the keys, at the held hours. The end is pulled from
    there, so the move and the new length go, or are asked about, together, and "Leave it" takes the bar home in one
    movement. Going home after "Leave it", an end takes the booking's own hours, so the bar is home at once: a jump
    of what was left of its way home.
  - A press that goes no further than a tap sends nothing new, and neither does one the browser takes away: a bar
    taken as it settled lands on its drop, and any other goes home from where it is drawn. Taking the bar by hand
    ends an hour held from the keys, as before, so an Enter after such a tap moves nothing.
  - While it settles onto a drop (about three quarters of a second, or a second and a half after a bounce), the bar's
    keys wait, as they do while a question stands: before, an arrow there held an hour from where the booking had
    been, drawn over the landing.
  - A press while its question stands takes nothing, as before, and now neither does a press in the moment the
    question has been asked and is not yet drawn (the spring's last frame asks it, and it is drawn a moment later).
    Before, that press was taken, and the next move of the hand drew the bar at the asked hours plus the whole pull.
  - A colleague's change landing while the bar is taken again ends the pull, and the bar stands at the booking's new
    hours.

## Decisions

- The offset is one number, drawn by one function and held by the spring, so what is drawn and where the spring
  starts cannot part.
- It changes only in the render that changes the hours shown (a layout effect on the question and on the hours a
  move puts the booking at), never in the handler that asks.
- The hand takes the bar where it is drawn. Its middle keeps the offset, the held hour's included; an end, whose pull
  changes the bar's edges, takes the hours the bar was drawn at or landing on instead, and what it sends is judged
  against the booking's own hours, so that a tap on an end still lands a drop it took. An end taken at a held hour and
  then only tapped sends nothing: the hold ended with the press.
- A question about a move counts as asked from the moment it is asked, not from when it is drawn.

## Checked

- 20 cases run the spring frame by frame and look at every place the bar is painted at: after a drag that asks, the
  bar's left edge plus its offset is where the asked hours stand, and it got there from the hand without a jump; the
  same after "Leave it", Escape, "Move it", a bounce off another booking, with less motion asked for, for a client,
  for a pulled end and a pulled marker, a window made narrower, a time typed over the question, a colleague's move,
  and the same pull twice. On the code before the change 15 fail; the 5 that pass are those that were right before
  (an end or a marker pulled, a colleague's move).
- 23 cases of the bar taken again by the hand, each looking at every place the bar is painted at, and at what is sent:
  - 12 added after the first review: by its middle (a provisional booking, a confirmed one, a tap, a press the browser takes
    away), by an end (a provisional booking, a confirmed one with "Leave it", a tap, and as it goes home), while its
    question stands, a key pressed while it settles, a colleague's change landing during the second pull, and a tap
    and a pull as it goes home after "Leave it". On the head first reviewed, 10 fail; the 2 that pass are a press
    while the question stands and an end taken as the bar goes home, which were right and are kept.
  - 9 added after the second: by its middle while two hours are held from the keys (a provisional booking, a confirmed one
    with "Leave it", a tap with an Enter after it, a press the browser takes away), by its end while they are held (a
    provisional booking, a confirmed one with "Leave it", a tap, a press the browser takes away), and a press in the
    moment its question is asked. On the branch's previous head, all 9 fail: the bar went back the held two
    hours at the press, or the press was taken and the bar drawn 120 px past the asked hours.
  - 2 guards of what that head already did right, which pass there too: by its middle in a bounce off another
    booking, and by its end, tapped as the bar settles onto a drop that carries a warning, which the drop still says.
- 30 planted faults, each a changed decision in the ribbon, all caught: 14 from before, 8 for the bar taken again as
  it settles or goes home (its offset zeroed at a press of its middle, the pull measured from the press, a tap sent
  home, an end taken at the booking's hours, the drop judged against the landing, an end's "Leave it" not carried
  home, the keys holding an hour while it settles, and a press the browser takes away sent home), and 8 for a press
  while an hour is held and a press as the question is asked (the held hour left out of the middle's offset; an end
  taken at the booking's hours over a hold; a tap of such an end, or a press of it the browser takes away, sending the
  held hours, one fault each; such an end jumping home; a press as the question is asked taken, one fault for each
  half of that rule; and an end's tap dropping the warning its drop carried).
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
- In the same browser, the bar held two hours on from the keys (drawn at 471.3 px, where 15:00 stands), pressed where
  it was drawn, and pulled half an hour on, measured in every painted frame. Now it stands at 471.2 px two frames after
  the press, follows the hand to 486.9 px, where 15:30 stands, in steps of at most 2.6 px; a provisional booking is
  sent at 15:30 – 19:30, and a confirmed one asks about 15:30 – 19:30, standing there, and sends that on "Move it". On
  the branch's previous head and on master the press threw the bar back 62.9 px, to the booking's own 13:00, and
  13:30 – 17:30 was sent or asked about.

## Open

- Taken by its middle in a bounce off another booking, inside that booking's give, the bar follows the hand as it was
  drawn until the hand has gone further than a tap; at that move its give is worked out again from the hand, and it
  steps towards the other booking's edge: 10.7 px in the case, at 40 px an hour, while the hand moved 4. Every other
  step is the hand's or the spring's.
- Pressed by its middle while an end is held lengthened or shortened from the keys (Alt with an arrow), the bar keeps
  its start where it is drawn and its end goes back to the booking's: the hold ends, and a pull moves the booking at
  its own length.
- The phase markers are not held while the bar settles; only the bar's own keys wait. That is older than this change
  and was not tried here.
- Nights that run past midnight are T-945, which builds on this.
