# T-1078: the front door's first screen stands before the app has come

- Status: in review, in the pull request that adds this file. Web app only: no setting. The photograph's lighter files
  come with the same request ([T-1118, part 2](T-1118-part-2-the-front-doors-photograph.md)).
- Impact: 4. Effort: a day. Dependencies: T-1064 (pages open sooner after a press), which it is built on;
  T-1058 (a release costs a visitor only what changed), which names its plugins in the same place of `vite.config.ts` and gives
  the shared code a script and a style sheet of its own.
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
- The page can be used no later than before, first visit and second, on a phone and in an office: no web font is asked for ahead of
  the app. In an office a second visit may come up to a hundredth of a second later, which nobody can see (below).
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
- `e2e/navigation.spec.ts`, the front door that is left early (T-1080): it waited for the first photograph in the page, which is the
  document's now, and left before the page's own had come. It was green then whatever the page did. It waits for both.
- `e2e/sspp-hardening.spec.ts`, the keyboard's way to the planning link: it looked for the link and asked it in a second
  question whether the keyboard was on it. Where the page took the first screen's place between the two, the link it asked
  had gone, though the keyboard stood on the page's own: red 12 times in 150. It asks in one question now: never in 150.
- `e2e/front-door-first-screen.spec.ts`: the same screen in a browser, property by property, on a phone and a computer; never a
  frame without the hall's name or its photograph, or in which a way in changes its colours; on a first visit no word of the page in
  a face that has not come; "Ask about a date" pressed before the form is there; another address.

## Measurements

From a hosted Linux machine with a line slowed underneath the browser; middle values. What is measured is the head's words, the
hall's name and the links, not the whole page.

First visits on the live site's own server, taken in the night to 27 December (run 52028051120), before T-1058 was live: when the
server's answer for "/" was there, the test put that night's document or this change's in its place, and all other files came from
the live server. Five goes each in Chrome; three in Safari's engine, where only the difference counts.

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

The gate ran on a small server that sends each file whole, in the order asked. It lets the photograph through before the page's own
files, so the page without this change is slower there than on the live site. The code was this change joined with T-1058, in a
rehearsal before T-1058 had landed; "before" is T-1058 alone. Seven goes each in Chrome, five in Safari's engine
(run 52035866685):

| First visit, the small server | before | after |
| --- | --- | --- |
| Chrome, old phone: the words / the page can be used | 6.08 / 5.48 s | 1.22 / 2.93 s |
| Chrome, phone: the same | 2.09 / 1.56 s | 0.54 / 1.14 s |
| Chrome, office: the same | 0.93 / 0.45 s | 0.22 / 0.42 s |
| Safari's engine, the old phone's line, processor not slowed: the same | 5.55 / 5.55 s | 1.27 / 2.70 s |
| Safari's engine, the phone's line: the same | 1.88 / 1.88 s | 0.66 / 1.13 s |

- "Can be used" on the small server had a rule fixed before the first number, in six cells of seven pairs. All six pass. An office's
  second visit is the same: 2 ms sooner in the middle of 282, later in 3 of 7. Before T-1058 was in it, that cell did not pass: 6, 10
  and 8 ms later in three runs, in at least 6 of 7. It was accepted then, because nobody can feel it and the words of that same visit
  come half a second sooner. One run that passes does not prove the delay gone.
- Those visits begin on a silent line. Somebody who is back within half a second waits behind the first visit's unfinished pictures.
  On the old phone, three goes a run, that was 0.33 s longer than without this change (1.70 s, was 1.37), and 0.28 s shorter in the
  run before (1.50 s, was 1.78): it depends on how much was still to come when the page was left.
- At a second visit the page can be used in Safari's engine after 0.84 s on the old phone's line, was 0.89, and after 0.73 s on
  the phone's, was 0.81.
- In Firefox, on a first visit over the phone's line, the words come after 0.45 s, were 0.76, and the page can be used at the same
  moment as before (0.77 s, was 0.76).
- With this change in it, T-1058's promise holds: two builds that differ in nothing but the release have the same 366 files
  (run 52037430492).
- Behind a company's proxy that speaks HTTP/1.1 a first visit in Chrome can be used sooner as well: after 0.34 s on an office's line,
  was 0.39, and after 0.86 s on a phone's, was 1.16. The photograph comes 0.06 and 0.35 s later there.
- Safari's engine starts a page's own clock (`performance.now()`) only when the document's answer is there, because the site sends
  `Cross-Origin-Opener-Policy`. Its times on the small server are counted from the start of the visit by the machine's clock.
- "Log in" pressed at once on a second visit opens 0.07 s later on the phone, 1.4 s sooner on the old phone.
- The document is about 2.6 kB larger, compressed: 13 ms of the old phone's line, 2 of the phone's, less than one of an office's.

## Left for later

- A lighter typeface would save more. The lighter photograph came with this change (T-1118, part 2), at the owner's word.
