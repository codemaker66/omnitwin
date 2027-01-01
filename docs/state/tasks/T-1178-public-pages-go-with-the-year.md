# T-1178: the public pages go with the year

- Status: in review, in the pull request that adds this file. Web and shared types. Nothing of it touches the 3D views, so it owes no check on the graphics card.
- Impact: 4. Effort: half a day. Dependencies: none.
- Source: the owner's request of 24 December 2026 to find what is broken and to mend what is certain; the owner agreed to it on 1 January 2027.

## What was wrong

On New Year's Day 2027 four things on the front page and on About were a year out.

- **Last year's prices came first.** Both pages listed every season that the venue has published. 2026 stood before 2027/28, £100 to £300 lower for the same package, and nobody can marry in 2026 any more.
- **The enquiry form on both pages still gave last year's prices.** Whoever asked about a wedding and typed last year into the date, a common slip in January, was told the rates of 2026. That the day has
  passed is said only once Send has been pressed.
- **The foot of both pages said "© 2026".** It was a written year.
- **About's headline counted a year too many.** "The hall has been lit for 233 years." took 1794 from the year alone. The House first met in the new hall on 17 September 1794, so 233 years are full on
  17 September 2027. It was wrong from every New Year's Day to the middle of September.

No test noticed: none asked about the prices or the foot in another year, and the one that asked about the count expected the wrong number.

## What changed

- `trades-hall-venue-truth.ts`: a season has its first and its last year as numbers, beside the words the venue printed. `weddingSeasonsFrom(year)` gives the seasons a wedding can still be in. A season leaves
  the pages on the New Year's Day after it. The last one stays, under its own years, until the venue has published the next: an empty list would say that the hall has no prices.
- `RoomsHomePage.tsx`, `FreshPage.tsx`: they list those. `enquiry-fit.ts` finds the season of the year asked for by the same numbers; it had a special case for "2027/28".
- `FreshEnquiry.tsx`: no rates for a day that Send would hold. The rooms that fit are still named.
- `fresh.css`: with one season left, its card would have been stretched over the whole width, each price half a page from its name. From 640 px up, which takes in most phones held sideways, the section's words stand
  beside it now, and the card has the width it had beside another. A phone held upright shows the same as before, one card fewer. A browser without `:has()` (Safari before 15.4, Chrome and Edge before 105,
  Firefox before 121) keeps the words above, and its card is at most 520 px wide.
- `fresh-copy.ts`: the year at the foot comes from the calendar.
- `rite-copy.ts`: `hallLitYears(on)` counts full years from 17 September 1794. Source: Crawfurd's Sketch of 1858 (`docs/trades-house/craft-research/12-gardeners.md`) and TheGlasgowStory. "232" is wider than "233",
  so on a tablet held upright the headline takes two lines, as it did all through 2026.
- `.well-known/security.txt`, which tells who finds a weakness where to report it, would have run out on 19 April 2027. It is good until 31 December 2027 now; RFC 9116 advises less than a year.

## Held by

- `trades-hall-venue-truth.test.ts`: which seasons are shown in 2026, 2027, 2028 and 2029, and that the numbers and the printed words of a season name the same years.
- `RoomsHomePage.test.tsx` and `fresh.test.tsx`: "lets a season go with its year", both pages as somebody finds them on 1 January 2027. The cases that want both seasons stand on 31 December 2026.
- `FreshEnquiry.test.tsx`: "says no rates of a day that has passed", on 1 January 2027 with 31 December 2026 typed. Two older cases that type a day in 2028 stand on a day of their own now.
- `public-copy-sweep.test.ts`: the count on both sides of New Year and of 17 September, and that the headline and the foot take their year from the day they are read. The older case "counts the years the hall
  has stood lit from its first use, 1794" expected the year less 1794 and is replaced by it.
- `front-door-responsive.spec.ts`: on each of its five screens, no list of prices for 2026 and none wider than 600 px. The same case, two checks more.

## Checked

- On a hosted machine, laid on the live commit e2fb78c6c: types and lint of the web app and the shared types, types of the API, all 4,688 tests of the shared types and the 11,852 page tests, none red, with the
  498 browser cases there and counted (run [53137888024](https://github.com/codemaker66/omnitwin/actions/runs/53137888024)).
- In Chromium: the front door's case on its five screens. With the old pages it is red on all five, with the old style sheet on the three wide ones (run [53125540970](https://github.com/codemaker66/omnitwin/actions/runs/53125540970)).
- Thirteen mistakes were planted, one at a time: each old file put back, a count by the years alone, a day late, a month early, a season dropped a year too early, none shown once the last has passed, words and
  numbers that differ, the enquiry form's season without its last year, and no rates for today itself. Each turned the right test red (run [53125534118](https://github.com/codemaker66/omnitwin/actions/runs/53125534118)).
- Looked at, before and after: both pages on six screens from 320 to 1440 px wide. None is wider than its screen.
- The mended pages in the engines of Chrome, Firefox and Safari at 320, 390, 639, 640, 768 and 1440 px, the last in dark as well: the same places within 2 px, and nothing wider than the screen. In Chromium also
  without the rules that need `:has()`: the card is 520 px wide from 640 px up (run [53125517582](https://github.com/codemaker66/omnitwin/actions/runs/53125517582)).
- The enquiry form in Chromium on a phone, a small phone and a computer, on both pages, with 12 June 2026 typed: no prices, nothing moves, and Send is held with "Choose a date from today onwards." The old form
  gives the prices of 2026 (run [53127882434](https://github.com/codemaker66/omnitwin/actions/runs/53127882434)).
- Not looked at: a real phone, a screen reader.

## Left

- A season is taken to be calendar years: "2027/28" stays until 31 December 2028, as the enquiry form has read it since it was written. If the venue means something else by it, two numbers change.
- From 1 January 2029 the pages would still show 2027/28, until the venue has published the next season.
- On a page that is left open over New Year the prices change with the next thing that it draws, the foot and the count only when it is opened again.
- The administrators' pricing page still says "© 2026" at its foot.
- No test watches the day on which `security.txt` runs out: a test that turns red by the calendar would hold up every change that day. The weekly look at CI has it on its list.
