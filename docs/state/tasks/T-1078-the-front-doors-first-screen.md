# T-1078: the front door's first screen stands before the app has come

- Status: in review, in the pull request that adds this file. Web app only: no setting, no picture touched.
- Impact: 4. Effort: a day. Dependencies: T-1064 (pages open sooner after a press), which it is built on;
  T-1058 (a release costs a visitor only what changed), which names its plugins in the same line of `vite.config.ts`.
- Source: a measuring pass over every page's first seconds, 24 December 2026.

## What was slow

A visitor's first look at the site was "Opening Venviewer…" on an empty page until the app and the page's own files had come:
six seconds on an old phone with a weak line, and for as long as a line stayed dead. The first screen
needs the document and the site's own style sheet, and none of the scripts.

## What changed

- `index.html` carries the first screen of "/": the head with its links, the hall's photograph, its name, a line and the ways in.
  `lib/front-door-block-plugin.ts` writes it there, with the rules it needs and no others.
  A build that may draw the hall itself (development, a preview) writes the walk where the live site has the tour, as its page does.
- The screen stands behind the opening screen in the file, so the watch over a dead line (T-1066) works at every address as before.
  That watch now asks for the opening screen, not for the whole document: a style sheet on its way can hold up the rest of it.
- `lib/front-door-block.ts` and `RoomsHomePage.tsx`: the page takes its place when it has come, before the browser paints. The
  hall's photograph on the screen stays beneath until the page's own has come. Without it the browser case saw 9 to 12 frames with
  no picture, because its server makes a browser ask before it uses one again: Chrome then asks for the hall anew as the page takes
  over. The live site lets it be kept for an hour, and a visitor may come back later.
- The page waits for that photograph's `load` and never calls `decode()`, which it did at first. While a decoding that this asked for
  runs, Safari's engine draws nothing for the picture. Films on a hosted machine showed the hall dark for a moment: in 32 of 96
  take-overs, with photographs that said `decoding="async"`, and in 18 of 18 openings on a slow line, with `sync` too. With
  `load` in none of 96 and none of 18 in that engine, nor in Chrome.
- On a first visit the page takes over in the browser's own type, in which the screen stands, and changes to the site's faces once they
  have come, each of its three types for itself. Before, it asked for them as it took over, and Firefox shows no word whose face is on
  its way for the first 100 ms: films on a hosted machine showed every word on the screen gone for some frames, in 139 of 144 first
  visits. With this in none of 60, nor in any second visit, Chrome or Safari's engine. No engine fetches more for it.
- Both photographs say `decoding="sync"`: they are drawn in the same frame as the words around them, not whenever the browser likes.
- `lib/home-route-preload-plugin.ts` and `index.html`: the files are asked for in the order in which they are needed, at every address
  that `index.html` serves: the style sheets, the app, the page's own code, and the photograph of the hall last. The sheets used to
  stand behind 140 KB of scripts, and the photograph, larger than all the rest, in front of the page's code.
- `pages/front-door/first-screen.css` has the rules for that screen, moved out of `RoomsHomePage.css`: page and document use the
  one file.
- The check of the live site, the photographs of it and `scripts/page-moves` ask for the app's own page at "/": the hall alone no
  longer proves that the app has started.
- `vite.config.ts` names the new plugin on a line of its own. The graphics-card gate watches that file, because it can reach what
  the card measures, so this change needs a graphics-card run (`.github/gpu/gpu-scope.mjs`: for that file alone).

How it works and the rules that keep it safe are in [Moving between pages](../../engineering/moving-between-pages.md).

## What must hold

- The screen is shown at "/" and nowhere else, and no other page's document has it.
- The document names no picture that a browser could fetch before the screen is brought out. Firefox reads ahead inside a
  `<template>`: with the photograph's plain address in there it fetched the hall at the sign-in, the tour and every staff page.
  Nothing on the screen or in the page's own list showed it. A test server's count of what it was asked for did, when each
  address was compared with the site as it was. The project's browser suite has Chrome only, which does not do this.
- Its words are the page's own. A build that cannot write them stops.
- Nothing holds up the opening screen while a style sheet is on its way.
- The page can be used no later than before on a phone, first visit and second: no web font is asked for ahead of the app. In an
  office a second visit comes about 6 ms later, which nobody can see.
- The style sheets are asked for before the app, and the photograph behind the app and the page's code, in Chrome, Safari's engine
  and Firefox. Safari's engine asks as it comes to them, so the document itself has that order. A build that cannot make it stops.
- As the page takes over, nobody sees it: the hall's name and photograph are there in every frame, and the link under the keyboard or
  a resting mouse keeps its colours.
- On a first visit that begins at "/", no word of the page that takes over is set in one of its three upright typefaces before that
  typeface has come. Where it never comes, the words stay in the browser's own type.
- A press on the screen before the page is there does what it says.
- What went wrong is said below it as soon as it is known; only the wait holds its words back for a moment.

## Held by

- `front-door-first-screen.test.tsx`: the words against the rendered page of both kinds of build, the addresses, the other
  documents, the build that stops, nothing to fetch in the built document, whose rules stand where, the keyboard, a press just
  then, both photographs drawn with the words, the one that stays and when it goes, the type that stays until the faces have come or
  failed, the wait below, the message that is not held back.
- `home-route-preload-plugin.test.ts`: the order of the files, and the build that stops. `planner-boot-prefetch.test.ts`: the
  photograph's script is one of the document's own, and does nothing at a planner's address.
- `public-copy-sweep.test.ts`, on the built pages: no script that waits for a style sheet stands before the opening screen; the sheets
  are named before the app, and the photograph last.
- `first-file-fails.test.tsx`: the watch acts as soon as the opening screen is there.
- `e2e/front-door-first-screen.spec.ts`: the same screen in a browser, property by property, on a phone and a computer; never a
  frame without the hall's name or its photograph, or in which a way in changes its colours; on a first visit no word of the page in
  a face that has not come; "Ask about a date" pressed before the form is there; another address.

## Measurements

From a hosted Linux machine with a line slowed underneath the browser; middle values. What is measured is the head's words, the
hall's name and the links, not the whole page.

First visits on the live site's own server: when its answer for "/" was there, the test put today's document or this change's in its
place, and all other files came from the live server. Five goes each in Chrome; three in Safari's engine, where only the difference counts.

| First visit, the live site's server | today | with this change's document |
| --- | --- | --- |
| Chrome, old phone (1.6 Mbit/s, 150 ms, processor slowed): the words / the page can be used / the photograph | 3.34 / 3.34 / 4.47 s | 0.94 / 3.01 / 4.56 s |
| Chrome, phone: the same | 1.03 / 1.03 / 1.07 s | 0.41 / 0.96 / 0.98 s |
| Chrome, office: the same | 0.42 / 0.42 / 0.42 s | 0.22 / 0.35 / 0.32 s |
| Safari's engine, the old phone's line, processor not slowed: the same | | 2.97 s sooner / 1.83 s sooner / 0.45 s later |
| Safari's engine, the phone's line: the same | | 0.66 / 0.34 / 0.25 s sooner |

- Go by go, on the old phone in Chrome the page can be used as soon as before: 0.01 s sooner in the middle, sooner in 3 of 5.
- The words are counted from the frame in which they are in the page. Today's fade in for another 0.62 s from there; this change's
  stand at full strength at once. So the win is at least what the table says.

The gate before that ran on a small server that sends each file whole, in the order asked. It lets the photograph through before the
page's own files, so today's page is slower there than on the live site:

| First visit, the small server | before | after |
| --- | --- | --- |
| Chrome, old phone: the words / the page can be used | 6.00 / 5.38 s | 1.18 / 2.89 s |
| Chrome, phone: the same | 1.75 / 1.20 s | 0.51 / 1.02 s |
| Chrome, office: the same | 0.86 / 0.39 s | 0.20 / 0.38 s |
| Safari's engine, the old phone's line, processor not slowed: the same | 5.46 / 5.46 s | 1.24 / 2.70 s |
| Safari's engine, the phone's line: the same | 1.72 / 1.72 s | 0.61 / 1.05 s |

- "Can be used" on the small server had a rule fixed before the first number, in six cells of seven pairs. Five pass. An office's
  second visit does not: 6 ms later in the middle of 212 (11 allowed), but later in 6 of 7. Two earlier runs said 10 ms and 8 ms. It
  was accepted, because nobody can feel it and the words of that same visit stand after 0.12 s, were 0.68.
- Chrome's figures from the small server were taken before the page kept the screen's type. That changes nothing until the page takes
  over, but there the browser works out the page's styles once more, so "can be used" is to be measured again with it. Safari's
  engine was measured with it.
- At a second visit the page can be used in Safari's engine after 0.75 s on the old phone's line, was 0.79, and after 0.61 s on
  the phone's, was 0.66.
- Behind a company's proxy that speaks HTTP/1.1 a first visit in Chrome can be used sooner as well: after 0.34 s on an office's line,
  was 0.39, and after 0.86 s on a phone's, was 1.16. The photograph comes 0.06 and 0.35 s later there.
- Safari's engine starts a page's own clock (`performance.now()`) only when the document's answer is there, because the site sends
  `Cross-Origin-Opener-Policy`. Its times on the small server are counted from the start of the visit by the machine's clock.
- "Log in" pressed at once on a second visit opens 0.07 s later on the phone, 1.4 s sooner on the old phone.
- The document is about 2.6 kB larger, compressed: 13 ms of the old phone's line, 2 of the phone's, less than one of an office's.

## Left for later

- A lighter photograph and a lighter typeface would save more. How the photograph looks is the owner's to judge.
