# T-1080: the presses still over half a second on a phone

- Status: in progress; the pull request that adds this file.
- Impact: 3. Effort: 2 days. Dependencies: goes on from [T-1064](T-1064-pages-open-sooner-after-a-press.md), whose record lists the five; uses the limit on waiting of [T-1075](T-1075-a-reading-that-nobody-answers.md).
- Source: the owner asked for every page in under half a second after its button is pressed. T-1064 left five presses above that on a phone, the first time.
- Terms: the same as there: from the press to the frame in which the new page's own heading and main content are painted, at the 90th percentile.

## What changes

**From the front door to About.** The front door of a phone fetches the planner's 102 files, 1.4 MB, by itself once it is quiet (the owner's choice of 6 November). On an Android phone it asked for all of them at once, and whatever page was pressed for had to wait behind them. They had been marked as unimportant from the start, but a line brings what it has been asked for in that order all the same.

- The planner's files now come the lightest first, and no more than 100 KB of them are on their way at a time. A file heavier than that comes alone. On an iPhone two come at a time, as before.
- The click on a link to another page calls off what is on its way. What had come of such a file is lost, and it is asked for from its beginning later.
- What is missing is asked for once that page has come and has finished with its own, however long it takes to come. On a weak line it would otherwise begin again beside it.
- A press on a Plan link leaves them on their way. As before, a mouse or the keyboard brings them all at once, and a finger brings nothing more: the planner's own page asks for them as it opens.

**Into the Day Board and the Diary.** Two things. The board opened on midnight, read the venue's own hour and drew again. The press now notes the hour that a venue starts with, so the board asks for the same range as the press has just asked for, and finds it answered. If the venue's own hour is another, the board goes by that as before. One small thing is new: at a venue that has never saved its settings, and whose day therefore ends at midnight, a board opened by a press between midnight and four in the morning shows the evening before until the settings have answered. Trades Hall has saved its own. And both drew their empty board first, even when the answer asked for at the press had come before it. They now read before the browser draws them, and an answer that is here is in their first picture.

**Away from About.** The word that swells and shrinks in its headline has the headline set anew for every frame, and on a phone the page that was pressed for had to wait its turn. From a press on, the word stands still; when no page has come after two seconds, it goes on.

**From the Day Board to a sheet.** The sheet and its checks came one after the other, and neither was asked for before the sheet's page stood. They are now asked for at the press, side by side, as the staff pages' first questions are since T-1064. Where checks made on this device still wait to be sent, the sheet reads those first and asks for the shared ones itself. A sheet that is refused still shows nothing of its checks: their answer is left unread.

**What the sheet says when it does not open.** The page asks the API by itself, so it had neither the limit on waiting nor words of its own. On a line that had gone dead it said "Loading sheet…" for good, and otherwise it could show "Failed to load (503)" or a browser's own words as its heading. Now:

| What happened | The page says |
| --- | --- |
| no answer for 35 seconds, no connection, an answer cut short, trouble on the server (429 or 500 and up) | "The sheet could not be opened just now." "Your link may be fine. Try again in a moment." |
| the API was asked without a sign-in (401): the session has ended, or the sign-in service could not be reached | "We could not check your sign-in." "Try again in a moment. If it says this again, sign in, and this sheet opens." With a link to the sign-in that leads back to the sheet |
| the answer is no sheet | "This sheet could not be read." "Reload the page. If it says this again, tell the event manager." |
| another refusal | "The sheet could not be opened." "Check that the handoff link is current, then try again." |

The words for a sheet that somebody may not see, that is gone, or whose approved version is missing are as they were. A line that has died is tried after eleven seconds; Chrome and Edge then give it up ten seconds later, and the sheet opens by itself (T-1075).

**One word on where a sheet stands.** When the venue approves a layout while its sheet is open, the sheet's own mark says "Not the approved sheet" and opens the right one. The review's band above it said the same a second time (T-1092), and before that "Awaiting approval". A sheet that had been replaced said "Superseded" and "Approved" together, on the screen and on paper. While the mark stands it now speaks alone: the band, the box and the sheet's own stamp go, and come back with the version in force.

**The sign-in form in its panel.** The form brings a width of its own, 400 pixels or the screen's less 40. On a phone of 375 pixels it ran 25 pixels over the panel's edge, to the edge of the screen. On a tablet and a computer it stood to the left in its panel (17 pixels on one side and 103 on the other at a width of 768; 25 and 45 at 1280), and "Sign up" hung four pixels under the words before it. Found on the live site while these presses were timed, and there since June. It now fills the panel on a phone and stands in its middle everywhere, also in the planner's sign-in window and on the page that lets another program in.

## Measurements

@MEASURED@

`packages/web/scripts/page-moves/measure.mjs` makes these again.

## Open

- **About to the front door's rooms, 619 / 643:** a phone is given the hall's photograph at 395 KB. A crop of its own for a tall screen is 225 KB. It waits for T-1078, which changes how the front door's first screen is written.
@OPEN@

## Checked

@CHECKED@
