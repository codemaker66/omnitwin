# T-1179: three pages say things where and when they can be read

- Status: in review, in the pull request that adds this file. Web only. It touches the walkable tour, so it owes the check on the graphics card.
- Impact: 3. Effort: half a day. Dependencies: none.
- Source: the owner's request of 24 December 2026 to find what is broken and to mend what is certain; the owner agreed to it on 1 January 2027.

## What was wrong

- **The bell on a phone.** Pressed before the notifications had come, it scrolled its menu as far as the menu was long at that moment. The list came, the menu grew and stayed where it was: the first
  notification stood on the menu's lower edge, and somebody who had come to read it had to swipe first.
- **An event day's page.** The board had one place for what became of a press. Two presses quickly after each other, and the late answer to the first wiped away what was said of the second. Where the second
  had been refused, nobody read it. And a report sent from the form and refused after somebody had typed over it, pressed the next one or closed the board was let go: its words stood nowhere any more.
- **The tour's first hint.** It is shown once, for eight seconds. For whoever asks for less motion, comes by a link to a room or has a line on which the hall takes longer than six seconds, those eight seconds
  began over a black stage, and could be over before there was anything to move in.

## What changed

- `DashboardLayout.tsx`: the list is brought up again as it grows. That ends with the first press, scroll or key in the menu, so nothing moves under a finger. A scroll by the browser itself ends nothing: it
  pulls the menu back when "Loading notifications…" gives way to a shorter line.
- `EventDayOpsPage.tsx`: each place on the board keeps its own words, and the form each report's. "Issue" is the report pressed last, while the form holds its words or none; any other is spoken of by its title,
  and "Issue logged" goes as the next one is begun in the form, which it would be read of. On a task only the press made last speaks. A late answer never moves the page away from the last press. The next press
  still clears what was said, with one exception: that a report is neither logged nor saved stands until the form itself is pressed again, or emptied. A report refused once its words have left the form is set
  aside as one that a sync finds refused is: it stands at the top with Copy and Discard, and the form says so until the next press, or until it is discarded. Pressed twice, its last answer decides.
  `device-answer.ts` lists the new wait with an end.
- `EventDayOpsPage.css`: the form's empty line keeps its place in the page, without any room, and margins stand in for the gap between the form's parts. A line that had no place and is given one makes Chromium and
  Firefox let go of the scroll, and what somebody types in jumped by the height of what came in at the top. Nothing looks different.
- `TwinViewer.tsx`: the hint waits until there is a view; a soft first picture is enough.
- `twin-copy.ts`: the list that the claim guard reads left out eight of the tour's lines. They are on it, and a line that is not on it fails a test.

## Held by

- `button-action-audit.spec.ts`, the case of the header's menus on a phone: what is unread comes after the press now, somebody who has gone back up to the links stays there, and one
  that comes while the open menu says that nothing waits is brought up as well. `DashboardLayout.test.tsx`: each way of using the menu ends the bringing up, and the browser's own scroll does not.
- The same file, the case of the event day's controls: on a phone a report is refused once the next one is being typed over it. It is named at the top, out of sight, and the field stays where it stands.
- `EventDayOpsPage.work-kept.test.tsx`: what is said of the last press stands when an earlier one is answered after it, at another place and at the same one; a refused report is kept, whoever is signed in and
  whatever the device does, and whichever of two answers comes first or both at once; what was said before is neither read out nor scrolled to again.
- Three older cases expect other words now. In `EventDayOpsPage.test.tsx` one awaited the fault itself, the first press's answer over the failure of the last one on the same task; it awaits the last one's. In
  `EventDayOpsPage.work-kept.test.tsx` two awaited "Issue logged" and "Issue saved on this device" over words typed since, which are another report's; they await the title.
- `TwinViewer.activity.test.tsx`: no hint, and not counted as seen, until there is a view, and none over a view that could not load.
- `twin-copy.test.ts`: every line the tour can say is on the guard's list.

## Checked

- **The bell**, in a browser on a phone: as mended green ten times out of ten. Red with the old menu, with a menu that pulls everybody back, and with one that takes the browser's own scroll for somebody's ([53102750423](https://github.com/codemaker66/omnitwin/actions/runs/53102750423)).
- **The event day's page**, in a browser: its case green three times out of three, red with the old page, and red with the form's empty line out of the page's flow, where the field being typed in moved by 67 pixels. Slow answers and later presses played through on two
  sizes of phone and a computer, before and after ([53097418151](https://github.com/codemaker66/omnitwin/actions/runs/53097418151)).
- **The tour's hint**, on a finished build with the first panorama ten seconds away: it comes with the view and stays its eight seconds ([53074510611](https://github.com/codemaker66/omnitwin/actions/runs/53074510611)). The tour's other cases and those beside them: 94 green ([53098519770](https://github.com/codemaker66/omnitwin/actions/runs/53098519770)).
- **Each test fails for the mistake it is there for:** 49 mistakes and old versions planted one at a time, each noticed in its own case ([53097884496](https://github.com/codemaker66/omnitwin/actions/runs/53097884496), [53097896762](https://github.com/codemaker66/omnitwin/actions/runs/53097896762), [53100877603](https://github.com/codemaker66/omnitwin/actions/runs/53100877603)).
- **The whole web package**, on master 2e18c5c20846: types, lint, 9,199 page tests, `.github`'s own 764; 498 browser cases there and counted ([53160518068](https://github.com/codemaker66/omnitwin/actions/runs/53160518068)).
- **Not tried:** a real phone, Safari on one, a screen reader. WebKit as Playwright brings it was asked about the scroll alone.

## Left

- A report refused while its words stand in the form is held by the form alone, as before: typed over after that, or the board closed, they are gone. What is said of it stands until the form is pressed again or emptied.
- Safari does not hold the scroll by itself: there a refused report that comes in at the top pushes the page down by its height, also under somebody who is typing. Measured in the WebKit that Playwright brings, not on a phone.
- A line added to a report that is on its way is not sent with it, and the sentence does not say so: pressed again, the issue is logged twice. As before.
- "Check the wording and try again." is also said to somebody whose account may not log issues. As before.
- One letter added to a report on its way counts as other words: refused then, it is named at the top, and its words are in the form too.
- On a phone of 320 by 568 pixels the first notification's two buttons stand below the menu's edge, as before.
