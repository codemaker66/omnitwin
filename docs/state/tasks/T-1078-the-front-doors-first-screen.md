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
- `lib/front-door-block.ts` and `RoomsHomePage.tsx`: the page takes its place when it has come, before the browser paints.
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
- The page can be used no later than before: no web font is asked for ahead of the app.
- A press on the screen before the page is there does what it says.
- What went wrong is said below it as soon as it is known; only the wait holds its words back for a moment.

## Held by

- `front-door-first-screen.test.tsx`: the words against the rendered page of both kinds of build, the addresses, the other
  documents, the build that stops, nothing to fetch in the built document, whose rules stand where, the keyboard, a press just then, the wait below, the message that is not held back.
- `public-copy-sweep.test.ts`, on the built pages: no script that waits for a style sheet stands before the opening screen.
- `first-file-fails.test.tsx`: the watch acts as soon as the opening screen is there.
- `e2e/front-door-first-screen.spec.ts`: the same screen in a browser, property by property, on a phone and a computer; never a
  frame without the hall's name; "Ask about a date" pressed before the form is there; another address.

## Measurements

MEASURED

## Left for later

- A lighter photograph and a lighter typeface would save more. How the photograph looks is the owner's to judge.
