# T-938: a planner the live room never admitted cannot save over a colleague's change

- Status: in review.
- Impact: 4. Effort: half a day. Dependencies: none.
- Source: a finding of the December 2026 review of the planner, taken by goal 22.

## What was wrong

The planner opens the layout's live room for anyone signed in on a saved layout, and the server admits only the
layout's owner and the venue's floor team. The page turned on the live room's way of answering a save conflict the
moment it started, before the server had said whether it admitted this person. So a client, whom the room never admits
and who sees nothing of it, had a conflicting save answered the way the room answers one: the page read the newer
version, kept its own copy of every piece it had touched, and saved again over it. If a colleague had just moved the
table the client then changed, the colleague's move was replaced, and neither of them was told.

## What has changed

- The live client turns the room's rebase on when the server admits the page (`live.hello`), no longer when the page
  starts. Until then, and for anyone the room never admits, a save that meets a newer version is refused and the
  conflict is shown, exactly as in a planner without the live room: their version is read to say what changed, and
  nothing of it is replaced.
- A page the room admitted keeps the rebase as before, including while a dropped connection reconnects.
- When the room revokes a page's access (its person's role or venue changed, or the layout did), the rebase is turned
  off again, as it already was when the page closed the room.
- New tests drive the real live client and the real editor store through a refused save: never admitted (signed in,
  before the socket opens, and while retrying a socket the room never admitted), admitted, admitted and reconnecting,
  revoked, and closed.

## Decisions

- Admission is decided only by the server, so the page waits for the server's word rather than guessing from the
  person's role. The editor store is unchanged: the live client already tells it which way to answer a conflict.
- A save conflict in the moment between opening the planner and being admitted is shown rather than rebased. Nothing
  is lost by that: the conflict offers the person their own version.
- A revoked page is treated as one the room no longer admits. It no longer sees or hears the room, so a rebase would
  replace a colleague's work as silently as it would for a page never admitted.

## Open

- A page the room admitted, whose connection drops and is then refused when it reconnects, keeps the rebase until the
  page closes the room: the server refuses silently, so the page cannot tell a refusal from a slow answer. Closing that
  needs the server to say when it refuses.
- The editor store's note beside its conflict setting still says the rebase is on while the live client is mounted;
  it is now on while the room has admitted the page. That note is for the store's next change to correct.
