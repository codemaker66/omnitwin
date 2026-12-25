# T-1066: a page whose own files will not load says so and opens again, in Safari too

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: a day. Dependencies: none. No migration, no change to the API, no graphics code.
- Source: a check of the site in real browsers on 24 December 2026, after the new planner's work on weak connections (T-1059)
  had measured what each browser does with a file that breaks off.

## What was wrong

1. **When the app's first file did not load, the page stayed on "Opening Venviewer…" for good**, in Safari, Chrome, Edge and
   Firefox alike: no words, no button. The first file is the app's own script, or the piece of React it cannot start without. The
   words for that moment existed ("Venviewer could not start. Reload this page to try again.") but stood in an attribute of the
   script's tag, and the build writes that tag anew. No visitor ever read them. The same happened when the file never came at all.
2. **Safari handed a broken file on to the next page.** A file that a page asks for ahead and that breaks off half way is kept by
   Safari, for this page and for the one after it. The app's own reload after such a break was given the same broken file, without
   the server being asked, and the visitor read "Something went wrong. Importing a module script failed." until they pressed
   "Reload Page", twice. Where the first piece had broken off, four reloads by hand did not open the page.
3. **The same failure read differently in each browser.** With the tab's one automatic reload spent, Chrome's visitors read
   "Couldn't reach the server" and Safari's the browser's own sentence.
4. **Firefox took a leaving visitor back.** Firefox breaks off everything still loading as soon as somebody sets out for another
   page. The app took that for a part that would not load, and its own reload brought them back to the page they had just left.

## What changes

The first script in the page's head (`packages/web/index.html`) watches over the page's own files until the app runs. Once it
runs, `route-error-boundary.tsx` answers for a page's parts, as before.

- The first file will not load: the page asks its server and, if that answers, opens itself again, once a minute at the most for a
  tab (the same guard and the same rules as the app's). Otherwise it says "Couldn't reach the server. Check your internet
  connection, then try again.", with a button: the recovery screen's own words.
- The first file never comes: after twelve seconds, and again after twenty-four, the page asks one small question. Chrome and Edge
  never notice by themselves that a line has died; a new question makes them look. After 25 seconds "This is taking longer than
  usual." and "Try again" stand beside the opening, which goes on, since the files may still come.
- Safari lets go of a broken file, because the page asks for it in another way (a question it calls off at once).
- The recovery screen has one wording for a part that will not load, in every browser.
- In Firefox a visitor who has set out for another page is not taken back, neither by the page's first script nor by the app. If
  they stayed after all, the words and the button come: after ten seconds in the app, after twenty-five on the opening screen.

## Measured in real browsers

The built site as it was on master and as this change builds it, behind the live site's own headers, on hosted machines. A small
visitor in the page writes down what is on the screen and presses what a person would. "By itself" means at the second load,
with nothing pressed.

| What goes wrong | Before | Now |
|---|---|---|
| **Safari 27.2 on a Mac** (run 51671377876, the first version of the script) | | |
| The first piece stops half way, on the front page or the planner's | never opened, not even after four reloads by hand | opens by itself |
| The app's first script stops half way | stuck until a reload by hand | opens by itself |
| No line for four seconds under the first piece | never opened | the words, one press |
| The first piece breaks off twice within a minute | never opened | the words, one press |
| A page opened by a press, its piece stops half way | "Something went wrong" twice, two presses | opens by itself |
| The same with no line for four seconds | the words, then "Something went wrong", two presses | the words, one press |
| **Chrome 158, Edge 158 and Firefox 161 on Linux** (runs 51676392950 and 51677886993, this version) | | |
| The first piece stops half way | stuck: no words, no button | opens by itself within a second |
| The app's first script stops half way | - | opens by itself within a second |
| The first piece breaks off twice within a minute | - | the words, one press |
| The first script never comes, on a line that lives | - | the words after 25 seconds, one press |
| The line dies without a word | - | Chrome by itself after 22 seconds; Edge and Firefox the words after 25, one press |
| A page opened by a press, its piece stops half way | opens by itself | opens by itself |
| The same with no line for four seconds | - | the words, one press |
| A visitor leaves while a page's part is on its way (Firefox) | taken back, 8 times out of 8 | arrives, 8 times out of 8 |

"-" was not played: the page had nothing to say then. In Chrome, Edge and Safari nobody was taken back, before or now. Edge had just
been started; it sent the small question over a new line and left the old files waiting, so its visitor needed the button.

A page on which nothing breaks sends not one request more: 39 before and 39 now in Chrome, Edge and Firefox, 56 and 56 in Safari,
counted at the server. One that is still opening after twelve seconds sends one small question, and a second one after twenty-four.

Style sheets that a page asks for ahead heal in Safari as they did: the app's own reload brings them, before and now.

The rows for Safari above are the first version of the script. The version that went live was played in Safari 27.2 on a Mac later
the same night, in 18 cases (run 51680261219): a first file, or a piece of it, that stops half way opens by itself within three
seconds, as does a page opened by a press; a line that dies without a word heals by itself after 25 seconds; for a first file that
never comes, and after Stop, the words stand there after 25 seconds and one press opens the page. On an iPhone (Safari 26.5,
simulator) only the page as it was has been played: it never opened after the first piece broke off.

The guard for Firefox listens to `beforeunload`, and browsers have been known to rebuild a page on the way back because of such a
listener. It costs nothing here: Chrome 158, Edge 158 (run 51692250955) and Firefox 161 (run 51701875628) kept the page as it stood
for a quick Back in all 18 tries each, on master and with this change, with the listener and without it.

## Checked

- `first-file-fails.test.tsx` runs the page's own script, taken from `index.html`, through every case above;
  `route-error-boundary.test.tsx` holds the app's half; `public-copy-sweep.test.ts` reads the script and its words in every page
  that the build writes. 38 pieces of the change were taken out one at a time, and a case went red for each.
- One new browser case in `navigation.spec.ts`: the first file breaks off, the page opens by itself; it breaks off again, the words
  and the button stand there; the button opens it. It passes five times out of five and is red without the change.
- Looked at on a phone, on a small phone and on a desk, on the front page and on the planner's opening, with the keyboard, and with
  scripts switched off ("Enable JavaScript to open Venviewer.", as before).
- The page's document grows by 1.4 KB as it is sent, and still fits into the first answer of the line.
- `scripts/check.sh` and all 671 tests of `.github` pass on the finished branch (run 51679072925).

## Left as it is

- The new planner (`packages/studio`) and the handheld demo in `public/amissing-book` are pages of their own and keep their own
  openings.
- A photograph that breaks off is there again at the next load, as before.
- In a document that has not come as far as its opening screen there is no place for the words, so a line that breaks off there
  leaves the page as the browser shows it.
- A page opened by a press whose part never answers, on a line that lives, keeps its waiting sign.
- Whoever presses Stop in Firefox while the app's first file is on its way sees the page open again by itself, once: nothing tells
  a page that Stop was pressed. Chrome and Edge offer the button after 25 seconds.
- A first file that will not load is not reported to Sentry: the reporter is part of the app that did not start.
