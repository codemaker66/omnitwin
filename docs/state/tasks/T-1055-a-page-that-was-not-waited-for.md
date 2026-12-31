# T-1055, fourth part: a page that was not waited for

- Status: in review, in the pull request that adds this file. The first three parts are
  [the tests that fail with nothing wrong](T-1055-tests-that-fail-with-nothing-wrong.md),
  [the page tests that look too early](T-1055-page-tests-that-look-too-early.md) and
  [what an answer moves](T-1055-what-an-answer-moves.md).
- Impact: 3. Effort: hours. Dependencies: none. One condition in one component; no migration, no graphics card.
- Source: the only red case of master's run 51979409207 on 26 December 2026, after a change of the API alone.

## What was wrong

"The retired home pages > send /landing to the front door" failed with "Unexpected unstubbed API request in unit test". It took 2,166 ms on
that machine, and 894 and 1,124 ms in the two runs before.

What stands round every page ([T-1064](T-1064-pages-open-sooner-after-a-press.md), `PageOpening.tsx`) tells the visitor, half a second after
a press, that the next page is on its way, and after two seconds it tries the line with a tiny question to the server. Where a press leads it
learns from the app's router; what is on the screen, from the router that draws the page. On the site the two are one. Five test files draw
the app's pages in a router of their own, and there the app's router never says a word. So each time such a page moved on, from `/landing` to
the front door or from a staff page to the sign-in, the frame took it for a page that never came. After two seconds it asked the server, and
the tests' setup refuses every request that no test has answered. A case that was over sooner passed.

**Visitors met it too**, as the review found on the live site. The frame begins to listen to the router only after the first page has run its
own effects. An old address whose page leads on at once has moved by then, and the frame never hears of it. The page stood there complete,
under "Opening the page…" for good, and after 25 seconds under "This is taking longer than usual." with "Try again". This was so at
`/trades-house` and `/trades-hall-leaflet` (to the leaflet) and at `/onboard` (to the sign-up), since T-1064 went live on 25 December. Nothing
was lost by it. The host itself leads on the addresses of the older front pages, `/landing` among them, before the app starts.

## What changes

- **The frame waits for nothing until its own router has said where it is going.** So it says nothing any more over a page that an old address
  has led to; for every press it is as before. Two new cases let the first page lead on, once with one router and once with two, and wait
  longer than any limit: nothing is said and nothing is asked.
- **`app-frame.test.tsx` answers the question.** It is the one file that uses the app's own router, so there the frame really waits, for as
  long as the machine needs. Any other request is refused there as before.

## Checked

26 December, on GitHub's runners (run 51982411805):

| | Before | Now |
| --- | --- | --- |
| `front-door-routes.test.tsx` on a machine with three busy loops for each processor, true times | 4 of 4 red, each time this very case, after 6.1 to 7.0 s | 4 of 4 green, the case as slow as before; `app-frame.test.tsx` beside it green as well |
| All six files with the frame's three questions a hundred times sooner, as on a machine that is a hundred times slower | 4 cases red, in three files | all 167 green |

- The four are this one, one more in the same file, one in `splat-access.test.tsx` and the first of `app-frame.test.tsx`. With the frame mended and
  that last file as it was, its case alone is still red: there the wait is real.
- Both new cases are red without the mend.
- `scripts/check.sh`: lint, types and the 282 tests that the change can reach.
