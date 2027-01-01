# T-1118, part 1: a picture is asked for once

- Status: in review, in the pull request that adds this file. Web only: no server code, no migration.
- Impact: 5. Effort: a day. Dependencies: none.
- Source: the owner's request of 24 December 2026 for pages that open at once and a smaller site. While a lighter front-door photograph was
  being tried in the engines of Chrome, Firefox and Safari (part 2), Safari's fetched the photograph of today as well, and then a third file.

## What was wrong

**An iPhone fetched up to four files for each picture and showed one.** Safari's engine fetches as soon as an `<img>` has an address, with
what the element has been told by then. React writes an element's attributes one after the other, in the order of the source: `src` fetched
the largest file, `srcSet` without its `sizes` the one for a picture as wide as the window, `sizes` at last the right one. In a `<picture>`
the `<img>`'s own file came on top, because React fills an `<img>` before it puts it there. And `loading="lazy"`, said last, came too late to
hold anything back. WebKit's own list has both halves of it as faults [190031](https://bugs.webkit.org/show_bug.cgi?id=190031) and
[276586](https://bugs.webkit.org/show_bug.cgi?id=276586), open since 2018 and 2024.

**Firefox fetched the first photograph twice:** over lines of 9 and 60 Mbit/s in 48 of 64 visits to the front page and to About, by the
line's own count. It asks again when an `<img>` is given the address that it has already, and has the file sent again unless it has come by
then. React 18 gives an address again whenever a picture is first drawn (`commitMount` in react-dom, for a load event that it may have
missed), and on a page that takes a moment to draw, the first request has left by then. In a
`<picture>` it asks sooner still: as soon as the `<img>` joins the `<source>`s, which React sees to before any of it is in the page, and anew
when the `<img>` then gets an address of its own.

What the pages fetched in pictures within a second and a half, on the site as it was, and as it is now (Firefox: a visit that fetched one twice):

| KB, before → after | iPhone, 3x screen | iPhone, 2x screen | Safari, computer | Firefox, phone at 3x | Firefox, computer | Chrome, phone at 3x |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| The front page | 2,035 → 764 | 2,372 → 281 | 1,759 → 608 | 1,188 → 793 | 1,006 → 611 | 884, as before |
| About | 5,313 → 334 | 3,335 → 235 | 4,997 → 423 | 448 → 337 | 535 → 331 | 997, as before |
| Enquiries | none | none | 519 → 124 | 3, as before | 127, as before | none |
| The Day Board | 1,374 → 177 | 689 → 79 | 1,442 → 245 | 136, as before | 248, as before | 177, as before |
| The rooms' plans | 1,528 → 225 | 1,993 → 225 | 1,528 → 254 | 257, as before | 257, as before | 254, as before |

## What changed

- `components/shared/SiteImage.tsx` is the one `<img>` of the app and, for a picture with other `sources`, its one `<picture>`. It tells the
  elements everything else first. Their addresses come last and together, once all of it stands in the page: the `<source>`s', then the
  `<img>`'s own. It gives none again unless it changes. So every engine chooses once and knows everything.
- The 48 pictures of 31 files go through it. Nothing else about them changed: the same files, sizes, words and order.
- `fetchPriority="high"` is written as React's types have it. react-dom 18.3 drops that name, which three places had each worked round.
- **About measures itself in its first frame.** It did so as it came to stand, which has the browser lay the page out at once and ask for its
  three typefaces, 224 KB. As long as React gave a picture its address while it was still drawing, the pictures were on the line by then.
  Asked for once the page stands, they came behind: in Chrome on a phone the first screen stood 0.3 s later than before. The
  `ResizeObserver` that followed a changing window now does the first measuring too, after the browser's own layout and before anything is
  painted. So the photograph is never seen without the drawn edge of its dome, and the typefaces go last.
- ESLint refuses any other `<img>` or `<picture>` in the app and names this component. One `<img>` stays as it is for now, in a file whose
  every change runs the graphics card's check: a card's picture in the walkable twin. It opens in view.

## Held by

- `components/shared/__tests__/SiteImage.test.tsx` writes down in what order an `<img>` learns what it is told, and where it stands by then.
- ESLint's rule keeps every picture on it.
- `pages/fresh/__tests__/fresh.test.tsx`: About is not measured before its first frame, and has the dome's edge drawn in that.

CI has no Safari engine, so what an engine then fetches is measured, not held: see below.

## When the pictures stand

All pictures of the first screen, in milliseconds from the opening of the page, half of the visits / nine in ten. Twelve visits each, turn about
on one hosted machine, over a real narrow line (9 Mbit/s, 30 ms each way); runs 52154219687 and, for About, 52165724055.

| | before | now |
| --- | ---: | ---: |
| iPhone, 3x: the front page | 2,686 / 2,743 | 2,073 / 2,124 |
| iPhone, 3x: About | 1,541 / 1,916 | 1,136 / 1,160 |
| iPhone, 3x: the rooms' plans | 3,487 / 3,518 | 1,858 / 1,871 |
| iPhone, 2x: the front page | 2,809 / 2,818 | 1,503 / 1,517 |
| iPhone, 2x: the rooms' plans | 2,829 / 2,843 | 1,803 / 1,809 |
| Firefox, computer: the front page | 1,862 / 1,942 | 1,847 / 1,917 |
| Firefox, computer: About | 1,764 / 1,878 | 1,088 / 1,097 |
| Chrome, phone at 3x: the front page | 1,981 / 2,068 | 1,875 / 2,050 |
| Chrome, phone at 3x: About | 1,169 / 1,249 | 1,242 / 1,249 |
| Chrome, phone at 3x: the rooms' plans | 2,160 / 2,217 | 2,109 / 2,262 |
| Chrome, computer: About | 1,287 / 1,367 | 1,298 / 1,366 |

In Chrome About's visits fall into two groups 75 ms apart, on both sides. On the slowed phone the photograph is painted about one frame later than
before (1,204 to 1,224 ms, run 52165696778). Having the page's address ask for it ahead won that frame back in some visits and lost it in
others, so it stayed out.

## Checked

- **What each page fetches,** before and after, in the engines of Safari, Firefox and Chrome (run 52153780152, the table above). Firefox asked for the
  first photograph twice in 12 of 24 visits, now in none of 24 (run 52149356528). Which file each way of writing a picture brings, in all three: run
  52147680158.
- **What crosses the line,** counted by the line itself, eight visits of each kind over 9 Mbit/s (30 ms each way) and 60 Mbit/s (8 ms). Firefox
  (run 52655971443): its first photograph twice in 48 of 64 visits, now in none of 64; the front page on a computer over the quicker line 1,729 KB in
  all, now 1,316; About on a computer over the slower one 1,359 KB, now 1,143, and its photograph painted after 1.15 s, was 1.79. Safari's
  engine (run 52658821384, four visits of each kind): About as an iPhone 6,215 KB in all, now 957, and the front page 2,632, now 1,289. Chrome: the
  same as before.
- **How it looks:** eleven pages on a phone and on a computer in the three engines, before and after, compared dot by dot from top to bottom (run
  52168698112). They show the same files and are the same to the dot, but for the moving part of the leaflet and a heading that comes in by itself,
  which differ between two visits to the site of before as well.
- **The drawn edge of About's dome stands in the first frame** at every width that has one, 105 visits in the three engines (run 52168463742). With the
  measuring put off by hand the first frame is bare, and the trial says so.
- **Fourteen planted faults** (run 52153725193): each turns a test red.
- **Joined with T-1080 and T-1109:** lint, types and `.github`'s own tests (run 52168726098), every page test of the web app, 25,431 of them (runs
  52169902098, 52170131458, 52171259003, 52172728849), and the browser cases that CI runs on its processors, as it
  runs them: 434 passed, and 54 skip themselves there, as they do on master (runs 52173070105, 52173526581, 52173814840, 52175087721, 52176009115, 52176434687, 52176452513, 52177393069).
- **On the master of 29 December, with everything else that waited** (T-1058, T-1078, T-1080, T-1109 and part 2): lint, types and `.github`'s own tests (run
  52571101986), the built site (52571572237), all 25,347 page tests that master has by then (52584354629, 52584424058, 52584465097, 52584499727) and the 435
  browser cases (52585494408, 52585869082, 52586953522, 52592794543, 52592961485, 52594734467, 52595550776, 52595676174): green.

## Not known

- No real iPhone was at hand. The engine measured is the one of Safari 26.4, as Playwright builds it for Linux. The faults above are Safari's
  own, on iPhones and Macs.
