# T-1171: the Day Board keeps still, and five small faults more

- Status: in review, in the pull request that adds this file. Web and API. No migration.
- Impact: 3. Effort: two days. Dependencies: none.
- Source: the owner's request of 24 December 2026 to find what is broken and to mend what is certain. These six were found on the way; the
  owner agreed to them on 30 December 2026.

## What was wrong

**On the Day Board a notice moved what was under the finger.** Whatever could not be read was said above the rooms, in up to six notices at
once, and inside an opened function above its buttons. They come and go by themselves whenever the line does, and what stood under them went
with them. Measured against a second board beside it that never lost its line:

| How far it moved, in pixels | phone | tablet | laptop |
| --- | ---: | ---: | ---: |
| the rooms | 720 | 638 | 566 |
| a button inside an opened function | 438 | 285 | 457 |
| a finger's aim at one room, after eight minutes without an answer | 420 | 376 | 349 |

In the last row another thing lay under the finger by then: a notice.

**A day that could not be read waited for a press,** on the wall as well, where nobody presses anything. The rota and the changes were asked
for again each minute. A function's notes waited for a press too. And building checks stood as old for up to a minute after everything else was
live again, because a browser says that it is back online a moment before its first requests get through.

**One wait was counted as two.** Somebody who opened a staff page while the sign-in service did not answer waited there, was led on to the
sign-in page and waited again from nothing: "Try again" came 25 seconds after the second page did. "Venue name unavailable" in the staff
header stayed until the page was loaded anew.

**An office with the boards open on a few screens came near the limit** of 100 requests a minute, which counts a person over all their screens.

**The word "lit" in the About page's headline never came to rest,** and a page that stands still should let a phone rest. **Four photographs of
the rooms lay twice** in the public folder, 3.4 MB.

**On a phone the words on About's card for the panorama tour could hardly be read.** The card has a picture of the building behind its words. When
its button takes a row of its own, the words above it stand across the bright middle of that picture. The page was drawn without its words and
their colour set against every point under them; so many of these stayed below 4.5 to 1:

| Width of the screen | 320 | 390 | 600 | 640 and more |
| --- | ---: | ---: | ---: | ---: |
| the heading | 41 % | 26 % | 6 % | none |
| the line under it | 54 % | 66 % | 48 % | none |

The browser cases that ask whether words can be read compare plain colours, and could not see it.

## What changed

- **One strip at the foot of the screen** (`DayBoardFoot.tsx`, its words in `lib/board-notice.ts`) says everything that could not be read, and from
  when what is still shown is. One press reads all of it again; one in vain is answered with when it was tried. It lies over the end of the
  page, which goes on for as far as the strip is high, so nothing is covered for good.
- **Inside an opened function a part that is old says "as read at 13:05" on its heading's own line,** where a place for it is kept free. What was
  never read is said in its own place, with its own "Try again". Of suppliers never read, the building's line says that they are not counted.
- **The day's sentence keeps its lines whichever way it is worded** (`boardHeadline` in `lib/day-board-rooms.ts`). From a read that has failed since
  nobody is called late: "is late: due at 12:40" becomes "was due at 12:40", which on some phones is a line less, and every room went up by 28
  pixels. All its wordings stand in one place, one of them seen; the tag on a room is as wide as the longer of its two.
- **On the wall the notice stays above the rooms.** Nobody presses anything there, and it has to be read from across a room.
- **The day is asked for again each minute,** a function's notes each half minute while they are old, and checks that could not be read once more
  as soon as the day has been, whichever of the two answers came first (`lib/use-day-failure.ts`, `lib/use-building-checks.ts`).
- **A wait goes along to the next page,** with the moment it began (`useSignInWait` in `PageOpening.tsx`), and is dropped when the service has
  answered. The venue's name asks again every 30 seconds, and at once when the connection is back.
- **Whoever works at a venue has 200 requests a minute** (`middleware/rate-limits.ts`). Everybody else has 100, and whoever the server has not
  verified is still counted by their address.
- **"lit" is lit once,** over 3.4 seconds, and stays lit; for whoever asks for less motion it stands lit from the start.
- **One copy of each photograph stays,** and the older addresses lead to it (`vercel.json`).
- **On a screen of up to 640 pixels the tour's card shows its picture first,** and the words stand beneath it on the picture's own dark ground
  (`fresh.css`). There every point under them reaches 11.9 to 1 or more. Wider screens are as they were. The words that stand in for the
  picture when it does not come were dark on dark at every size; they are light now.

## Held by

- `e2e/day-board.spec.ts` opens the board on a laptop and on the smallest phone, has it lose the day, the suppliers, the checks and the line one
  after the other, and asks each time whether anything on the page or inside an opened function stands elsewhere, and whether the sentence is
  as high at every width.
- `e2e/front-door-responsive.spec.ts` sets the words on the tour's card against the picture drawn behind them, in seven windows from the smallest
  phone to a laptop, and the picture's own words against the card's ground (`contrastOnPicture` in `e2e/support/readability.ts`, which gives
  nothing for words off the screen or behind something).
- `day-board-rooms.test.ts` and `day-board-css.test.ts`: every wording of the sentence once, in the same place and the same type.
- `board-notice.test.ts`, `DayBoardFoot.test.tsx`, `use-day-failure.test.ts`, `use-building-checks.test.tsx`: which words, for which parts, from
  when, and when each is asked for again.
- `rate-limit-identity.test.ts`: who has 200 and who has 100. `vercel-redirects.test.ts` asks for each of the older addresses.
- `LongWait.test.tsx`, `SignInPlace.test.tsx` and `DashboardLayout.test.tsx`: one wait over two pages, and a new one after a form that has come;
  the venue's name, asked for again where it could not be read and left standing where it had been.
- `one-after-another.test.tsx` was missing since T-1080: a page counts as here before its first picture can say that it has loaded. Without it the
  front page and About would wait for a photograph the browser has already.

## Checked

- **A finger on a room's card** (a phone, a tablet, a laptop; the server answers nothing for eight minutes): before, the card slid 420, 376 and 349 pixels away and a notice lay under the finger; now it stays where it was, to the pixel. The same at six sizes and in four states of the board, through 13 failures one after another: no room and no button moves.
- The day's sentence is as high at every width from 160 to 640 pixels whether the suppliers can be read or not, and the tag on a room as wide.
- The strip covers nothing that can be pressed and not reached: the page goes on as far as the strip is high.
- 75 planted faults each turn a test red. So do the 41 that the reviewer planted: four of theirs went unnoticed at first, and three cases more now hold them.
- The whole of it as the checks ask, on everything else of ours that waits: every page test, 25,338 of them (runs [52746665435](https://github.com/codemaker66/omnitwin/actions/runs/52746665435), [52747362308](https://github.com/codemaker66/omnitwin/actions/runs/52747362308), [52748050827](https://github.com/codemaker66/omnitwin/actions/runs/52748050827), [52748148129](https://github.com/codemaker66/omnitwin/actions/runs/52748148129)); the browser cases in eight parts, 436 passed and none tried again (runs [52748870866](https://github.com/codemaker66/omnitwin/actions/runs/52748870866), [52749280092](https://github.com/codemaker66/omnitwin/actions/runs/52749280092), [52749397813](https://github.com/codemaker66/omnitwin/actions/runs/52749397813), [52752731922](https://github.com/codemaker66/omnitwin/actions/runs/52752731922), [52753627998](https://github.com/codemaker66/omnitwin/actions/runs/52753627998), [52753962052](https://github.com/codemaker66/omnitwin/actions/runs/52753962052), [52754000280](https://github.com/codemaker66/omnitwin/actions/runs/52754000280), [52754319544](https://github.com/codemaker66/omnitwin/actions/runs/52754319544)); the built site [52742424943](https://github.com/codemaker66/omnitwin/actions/runs/52742424943); the real product with its server and database, all eight walks through it passed (run [52742269571](https://github.com/codemaker66/omnitwin/actions/runs/52742269571); the run ends red only because the scoreboard refuses the name of a throwaway look that was laid beside the walks).
- The tour's card came last: its case passes ten times out of ten and is red for each of six planted faults, and the 58 browser cases that open About and 3,075 tests of its pages and of the styles pass with it (run [52755339410](https://github.com/codemaker66/omnitwin/actions/runs/52755339410)). Lint and types of the web app and the server, and all 497 browser cases counted (run [52755395903](https://github.com/codemaker66/omnitwin/actions/runs/52755395903)).
- Three fresh readers went through it, one after the other, the last of them through the tour's card alone; what they found is mended.
- **Not checked:** a real phone, a real sign-in service that stands still, the live site.
- On everything that was to go live before them, as it stood on 30 December, and with the tour's hint on it: every page test, 25,362 passed; every browser case that runs without the graphics card, 438 passed at the first try and 54 that are left out on purpose; the finished build and its page-load case; the Day Board's case and the tour card's case ten times each, and red for each of nine planted mistakes; lint, types and all 498 browser cases counted (runs [52861530581](https://github.com/codemaker66/omnitwin/actions/runs/52861530581), [52861626103](https://github.com/codemaker66/omnitwin/actions/runs/52861626103), [52862017244](https://github.com/codemaker66/omnitwin/actions/runs/52862017244), [52865000554](https://github.com/codemaker66/omnitwin/actions/runs/52865000554), [52865031545](https://github.com/codemaker66/omnitwin/actions/runs/52865031545), [52865059318](https://github.com/codemaker66/omnitwin/actions/runs/52865059318), [52865084749](https://github.com/codemaker66/omnitwin/actions/runs/52865084749), [52865931935](https://github.com/codemaker66/omnitwin/actions/runs/52865931935), [52866052011](https://github.com/codemaker66/omnitwin/actions/runs/52866052011) and the seven after it).
- The server's own suites with their databases, on the whole day as it is laid on 31 December: 10,712 cases passed and none failed, each of the 107 required database suites in full, and the database gates (runs [52907730472](https://github.com/codemaker66/omnitwin/actions/runs/52907730472), [52907976269](https://github.com/codemaker66/omnitwin/actions/runs/52907976269), [52908004288](https://github.com/codemaker66/omnitwin/actions/runs/52908004288) and [52908445276](https://github.com/codemaker66/omnitwin/actions/runs/52908445276)). On the same state too, each step as CI's workflow words it: lint, the types of every package, the full build with its bundle checks, the server's image, the shared packages and the tools (runs [52910588012](https://github.com/codemaker66/omnitwin/actions/runs/52910588012), [52910651445](https://github.com/codemaker66/omnitwin/actions/runs/52910651445), [52910116557](https://github.com/codemaker66/omnitwin/actions/runs/52910116557) and [52910525103](https://github.com/codemaker66/omnitwin/actions/runs/52910525103)).
- On 1bbe539e0cb5, everything that goes live before them as it stands on the morning of 31 December (with #897, #891, #896 and T-1173, on paper): laid without a clash, the very lines that were tested, and the three test cases that came after them. Lint, types, the scripts' own tests, the four page test files that came or changed last and all 498 browser cases counted, on the same state without T-1173 (run [52914836398](https://github.com/codemaker66/omnitwin/actions/runs/52914836398)). The setup sheet with T-1173 and these together: tried when T-1173 is on master.

## Left

- On a phone whose own clock was more than a minute out, "Clock corrected" takes a line of its own under the date, once, and moves what is under
  it by 16 pixels.
- Suppliers whose very first read fails just after the day's has come wait for their own next minute; a press reads them at once.
- Not checked: a real phone, a real sign-in service that stands still, the live site.
