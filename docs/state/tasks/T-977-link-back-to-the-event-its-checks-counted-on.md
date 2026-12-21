# T-977: a sheet that followed its checks to no event links back to the event they counted on

- Status: in review, in the pull request that adds this file. Its figures (the hosted run's steps and counts) are in that pull request's description.
- Impact: 1. Effort: half a day. Dependencies: T-916 (merged). No migration, no API change.
- Source: the release lead's follow-up 1 on #685's last head: when a sheet follows to "no event" mid-setup, put a link in the alert to the sheet of the event its checks counted on.

## What a person gets

- When a layout's events change under an open sheet so that its checks now count on no event (the office links a second live event to a reused layout, or the layout's only event is taken away), the alert that says so carries a link after its words: "Open the sheet for the event its checks counted on". It opens the same layout's sheet with that event named in its address, and that sheet shows the checks made there, a colleague's among them. The alert's words are unchanged and it stays a live region; the link is an ordinary link, so it takes the keyboard and a screen reader reads its name.
- The link names the event the checks counted on last, not one they counted on before: after a sheet went from one event to another and then to no event, it leads to the second.

## Decisions

- **No event name.** The page holds no event names. The name is read by the sheet's workspace, for the sheet's own address only, and is absent while it loads or when it cannot be read; the event a sheet followed to is never read at all. So the link says the same plain words whether or not a name could be known, and no new request was added for a name.
- **Only when the event is still served.** Before it offers the link the sheet asks the server for the checks of that event, the same read the sheet it leads to makes first. The server answers by the address it is asked: it answers with that event only while the event goes ahead and the layout serves it. When the event was cancelled or left the layout, or the answer does not come, no link is shown and the alert reads as it did before; the "Today's rooms" note beside it still leads to the day's rooms. A link is not shown to a sheet that would show other checks than the ones it promises (the answer could still change between the read and the click).
- **Who may open it.** The route and the API admit by the layout (the venue's floor or the layout's owner, and the route's role list), not by the event. The link keeps the layout, so whoever could open this sheet can open that one. The read made before the link is shown carries the same sign-in as the sheet's own reads.
- **Only the move to no event.** The lead asked for that move. The reverse (a sheet that follows from no event to an event, linking back to "no event") was not built, and could not be built truthfully: a sheet opened with no event is answered with the layout's only event going ahead, so an address for no event does not lead back to the checks made with no event while two events went ahead. A move from one event to another also offers no link; the earlier event is named in the words.

## What has changed

- `packages/web/src/pages/HallkeeperPage.tsx`: the alert's data carries the event its checks counted on (null when there is none to offer), found by one read of the shared checks by that event's address when the follow is to no event; the alert renders the link after its words. Nothing else on the page changed.
- `packages/web/src/pages/__tests__/HallkeeperPage.scope-moved.test.tsx`: seven cases (the link and its address; that following it shows the event's checks; the last event, not an earlier one; no link from no event; no link on a move to an event; no link for a cancelled event or one that left the layout; no link when the server cannot answer), and the notice helper reads the alert's own words, so the words are checked as before.

## Open

- A link to the most recent event only. After a sheet went through two events before no event, the words name that the earlier checks are with an event, and the link leads to the last one.
- The name of the event is not on the link (see Decisions). Showing it would need the page to read the event, or the workspace to hand it up.
