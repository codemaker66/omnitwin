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

## Decisions

- The offset is one number, drawn by one function and held by the spring, so what is drawn and where the spring
  starts cannot part.
- It changes only in the render that changes the hours shown (a layout effect on the question and on the hours a
  move puts the booking at), never in the handler that asks.

## Checked

- 20 cases run the spring frame by frame and look at every place the bar is painted at: after a drag that asks, the
  bar's left edge plus its offset is where the asked hours stand, and it got there from the hand without a jump; the
  same after "Leave it", Escape, "Move it", a bounce off another booking, with less motion asked for, for a client,
  for a pulled end and a pulled marker, a window made narrower, a time typed over the question, a colleague's move,
  and the same pull twice. On the code before the change 15 fail; the 5 that pass are those that were right before
  (an end or a marker pulled, a colleague's move).
- 14 planted faults, each a changed decision in the ribbon, all caught.
- In Chromium at 1366 by 641, before and after, the bar measured in every painted frame from the moment it is let
  go until it is at rest.

## Open

- Nights that run past midnight are T-945, which builds on this.
